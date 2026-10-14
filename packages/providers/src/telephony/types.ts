import type { AppError, AudioProfile, CallStatus, LiveCallEvent, Result } from "@voxai/core";
import type { AudioChunk, Credentials } from "../types";
import type { TelephonyWebhookKind } from "./routes";

/**
 * The telephony contract: placing calls, and the media stream once one connects.
 *
 * Telephony differs from the other three provider kinds in a way that shapes this
 * whole file: **the provider calls us, not the other way round.** We ask Twilio to
 * dial a number, Twilio dials it, and then Twilio opens a WebSocket to our engine
 * carrying the audio. So an adapter here has three jobs rather than one — issue
 * the outbound request, answer incoming calls, and translate the media socket's
 * frames.
 *
 * That inversion is also why the webhook signature check lives in the adapter.
 * Every provider signs its webhooks differently, and an unverified webhook
 * endpoint lets anyone on the internet start a call on our account.
 */

// ------------------------------------------------------------------ dialling

export type PlaceCallParams = {
  /** E.164, validated by `e164Schema` in `@voxai/core` before reaching here. */
  readonly to: string;
  /** One of the workspace's own numbers, also E.164. */
  readonly from: string;
  readonly credentials: Credentials;
  /**
   * Where the provider should connect the media stream. A `wss://` URL on our
   * engine, carrying a signed token that identifies the call — the provider will
   * connect to whatever we give it, so the token is what stops a third party
   * attaching to a call by guessing the URL.
   */
  readonly streamUrl: string;
  /** Where the provider should POST status changes. */
  readonly statusCallbackUrl: string;
  /**
   * Hard ceiling the provider enforces itself, as a backstop to our own limit. A
   * bug in our engine must not be able to hold a line open indefinitely.
   */
  readonly maxDurationSec: number;
  /**
   * Ask the provider to record. Recording is stored by them and fetched later. A carrier
   * with no record flag on its dial request ignores this and offers `startRecording`.
   */
  readonly record: boolean;
  /**
   * Rings for this long before giving up. Distinct from `maxDurationSec`, which
   * covers the conversation.
   */
  readonly ringTimeoutSec?: number;
  readonly signal?: AbortSignal;
};

export type PlacedCall = {
  /** The provider's own call identifier, stored so status webhooks can be matched. */
  readonly providerCallId: string;
};

// -------------------------------------------------------------- media stream

/**
 * One frame from the provider's media socket.
 *
 * `start` carries the metadata the engine cannot know in advance. For an inbound
 * call there was no outbound request, so this frame is the first time we learn who
 * called and which of our numbers they dialled.
 */
export type MediaEvent =
  | {
      readonly type: "start";
      readonly providerCallId: string;
      /** The provider's stream identifier, needed to address audio back at it. */
      readonly streamId: string;
      readonly audio: AudioProfile;
      /** Present on inbound calls, absent when we placed the call ourselves. */
      readonly from?: string;
      readonly to?: string;
      /** Anything we attached when placing the call, echoed back. */
      readonly customParameters?: Readonly<Record<string, string>>;
    }
  | { readonly type: "audio"; readonly chunk: AudioChunk }
  /** A keypad press, on providers that report DTMF in-band. */
  | { readonly type: "dtmf"; readonly digit: string; readonly timestampMs: number }
  /**
   * A marker we sent has finished playing.
   *
   * The only reliable way to know the caller actually *heard* something. Audio is
   * buffered on the provider's side, so "we sent it" and "they heard it" are
   * hundreds of milliseconds apart — and that gap is exactly what makes barge-in
   * hard: the agent has to stop speaking based on what the caller has heard, not
   * on what we have written to the socket.
   */
  | { readonly type: "mark_reached"; readonly name: string }
  | { readonly type: "stop"; readonly reason?: string }
  | { readonly type: "error"; readonly error: AppError };

/**
 * A live media connection to one call.
 *
 * `clear` is the counterpart of `SynthesizerSession.cancel`, and both are needed
 * for barge-in: cancelling synthesis stops new audio being generated, while
 * `clear` discards what the provider has already buffered. Without the second, the
 * agent keeps talking for as long as the buffer lasts after being interrupted,
 * which is the single most common way a voice agent feels broken.
 */
export type MediaSession = {
  readonly events: AsyncIterable<MediaEvent>;
  /** Sends agent audio to the caller. */
  readonly writeAudio: (chunk: AudioChunk) => Promise<void>;
  /** Discards audio already queued at the provider. */
  readonly clear: () => Promise<void>;
  /**
   * Queues a named marker behind the current audio. The provider echoes it back as
   * `mark_reached` once everything before it has played.
   */
  readonly mark: (name: string) => Promise<void>;
  /** Hangs up. */
  readonly hangup: () => Promise<void>;
  readonly close: () => Promise<void>;
  /**
   * Shows the caller what the conversation is doing: live transcript, turn latency, how
   * the call ended. Only a client we wrote can display these, so only the browser adapter
   * implements it; a carrier's media socket has nowhere to put them.
   */
  readonly publish?: (event: LiveCallEvent) => Promise<void>;
};

// ---------------------------------------------------------------- webhooks

/**
 * A verified provider webhook, normalised across providers.
 *
 * Returned by `parseWebhook`, which verifies the signature first. An unverified
 * webhook is indistinguishable from an attacker's POST, and these endpoints have
 * to be public for the provider to reach them.
 */
export type TelephonyWebhook =
  | {
      readonly type: "incoming_call";
      readonly providerCallId: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly type: "status";
      readonly providerCallId: string;
      /**
       * The carrier's status, in its own words where it reports one (Twilio's `no-answer`,
       * Vonage's `unanswered`). A carrier that tags events instead (Telnyx) or reports the
       * outcome on a different field (Exotel's `answered`) has its adapter emit the closest
       * of those words. The adapter's own `callStatus` maps it onto our `CallStatus`; the
       * engine then applies the transition rules, since it knows what state the call was
       * already in.
       */
      readonly providerStatus: string;
      readonly durationSec?: number;
      /** Only on the terminal status, and only when recording was requested. */
      readonly recordingUrl?: string;
    }
  | {
      readonly type: "recording_ready";
      readonly providerCallId: string;
      readonly recordingUrl: string;
      readonly durationSec?: number;
    };

/**
 * What the engine sends back on the incoming-call webhook.
 *
 * `respond`: the body is the answer, as TwiML or Plivo XML. `acknowledge`: the call
 * was already answered out of band, so the webhook only needs a 200.
 */
export type IncomingCallAnswer =
  | { readonly kind: "respond"; readonly contentType: string; readonly body: string }
  | { readonly kind: "acknowledge" };

/**
 * How to request a recording the carrier reported.
 *
 * `header`: send this `Authorization` value. `anonymous`: send no credentials, because the
 * URL is pre-signed, public, or not on the carrier's own host, and the account's
 * credentials must not travel anywhere else.
 */
export type RecordingAuthorization =
  { readonly kind: "header"; readonly authorization: string } | { readonly kind: "anonymous" };

/**
 * Which workspace an unverified webhook concerns, read before its signature can be
 * checked (the signature needs that workspace's secret). An incoming call names one of
 * our numbers, in E.164; a status change names the carrier's call id.
 */
export type WebhookRouting =
  | { readonly kind: "number"; readonly dialled: string }
  | { readonly kind: "call"; readonly providerCallId: string };

export type TelephonyAdapter = {
  readonly providerId: string;
  readonly audio: AudioProfile;

  readonly placeCall: (params: PlaceCallParams) => Promise<Result<PlacedCall>>;

  /**
   * Rewrites a number as the carrier writes it into E.164, for carriers that do not send
   * E.164 themselves. Vonage drops the leading `+`; Exotel uses Indian national format.
   *
   * The engine applies it to the dialled number in a raw webhook body before looking up
   * which workspace owns it, because that lookup runs before the adapter has parsed
   * anything and stored numbers are E.164. Absent means the carrier already sends E.164.
   */
  readonly toE164?: (carrierNumber: string) => string;

  /**
   * Hangs up a call we are not holding a media session for — a queued call the user
   * cancelled, or one whose engine worker died.
   */
  readonly endCall: (params: {
    readonly providerCallId: string;
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }) => Promise<Result<void>>;

  /**
   * Transfers a live call to another number. `warm` announces the transfer to the
   * destination first; `cold` connects the two legs immediately.
   */
  readonly transferCall: (params: {
    readonly providerCallId: string;
    readonly to: string;
    readonly mode: "warm" | "cold";
    /**
     * The engine's public origin. Plivo will not take transfer instructions inline and
     * fetches them from the engine by URL instead.
     */
    readonly engineOrigin: string;
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }) => Promise<Result<void>>;

  /**
   * Starts recording a live call, for carriers whose dial request has no record flag.
   *
   * Present only on those carriers: the engine calls it once the media stream names the
   * live call, and on every other carrier `PlaceCallParams.record` already did the job. The
   * recording is reported later through a `recording_ready` webhook to `callbackUrl`.
   */
  readonly startRecording?: (params: {
    readonly providerCallId: string;
    readonly credentials: Credentials;
    /** The longest the recording may run, so it covers the whole call. */
    readonly maxDurationSec: number;
    readonly callbackUrl: string;
    readonly signal?: AbortSignal;
  }) => Promise<Result<void>>;

  /**
   * Verifies and parses a webhook.
   *
   * Takes the raw body as text, not a parsed object: signature verification hashes
   * the exact bytes the provider sent, and JSON round-tripping changes them.
   *
   * Returns `Err` with `forbidden` when the signature does not verify. Never fall
   * back to trusting an unsigned request — that turns this endpoint into an open
   * relay for starting calls on the workspace's account.
   */
  readonly parseWebhook: (params: {
    readonly rawBody: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly credentials: Credentials;
    /** The exact public URL the provider posted to. Twilio signs it. */
    readonly url: string;
  }) => Result<TelephonyWebhook>;

  /**
   * Reads the routing key from an unverified webhook, the same way `parseWebhook` reads the
   * verified one, so the two cannot disagree about which field or encoding counts.
   *
   * Nothing it returns is trusted: the engine uses it for one lookup, verifies the request
   * with that workspace's credentials, and then checks the verified event names the same
   * number or call. Null when the request carries no usable key.
   */
  readonly routeWebhook: (params: {
    readonly rawBody: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly endpoint: TelephonyWebhookKind;
  }) => WebhookRouting | null;

  /**
   * This carrier's status vocabulary mapped onto `CallStatus`, or null for a string that
   * changes nothing (a progress event, or one the carrier added later). The engine still
   * decides whether the call may move to that status.
   */
  readonly callStatus: (providerStatus: string) => CallStatus | null;

  /**
   * How the worker should authorize downloading `recordingUrl`.
   *
   * Each carrier stores recordings differently, so the adapter decides: which hosts take
   * the account's credentials, and in which scheme. Returns `Err` when the URL needs
   * credentials the workspace has not stored (`credential_missing`), when it is not a valid
   * URL, or when a carrier host is reached over plain HTTP (`invalid_input`).
   */
  readonly authorizeRecording: (params: {
    readonly recordingUrl: string;
    readonly credentials: Credentials;
  }) => Result<RecordingAuthorization>;

  /**
   * Answers an incoming call and points its media stream at us.
   *
   * Providers do this in one of two ways, and `IncomingCallAnswer` names which one
   * happened so the engine never branches on the provider. Twilio and Plivo read
   * markup out of the webhook response. Telnyx ignores the response and needs REST
   * commands against the call, which this issues before resolving.
   */
  readonly answerIncoming: (params: {
    readonly providerCallId: string;
    readonly streamUrl: string;
    /** Attached to the stream and echoed back in the `start` frame. */
    readonly customParameters?: Readonly<Record<string, string>>;
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }) => Promise<Result<IncomingCallAnswer>>;

  /** Attaches a provider media socket to a session. */
  readonly attachMediaSocket: (params: {
    readonly socket: WebSocket;
    readonly signal: AbortSignal;
  }) => MediaSession;

  /**
   * Every number on the carrier account, on carriers with an API to list them.
   *
   * VoxAI never buys or releases numbers: the user imports numbers they already own. Absent
   * means the carrier has no usable list API, so the user types the number in instead.
   */
  readonly listNumbers?: (params: {
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }) => Promise<Result<readonly CarrierNumber[]>>;

  /**
   * Points a number's incoming calls at `url`, or clears VoxAI's routing when `url` is null.
   *
   * A carrier that cannot clear returns `unsupported`, which the caller reports as leaving
   * the carrier unchanged rather than as a failure.
   */
  readonly setInboundUrl?: (params: {
    readonly credentials: Credentials;
    readonly providerNumberId: string;
    readonly url: string | null;
    readonly signal?: AbortSignal;
  }) => Promise<Result<void>>;
};

export type CarrierNumber = {
  /** E.164. */
  readonly phoneNumber: string;
  /** The carrier's handle for the number, which `setInboundUrl` takes. */
  readonly providerNumberId: string;
  /** The carrier's friendly name for the number, when it has one. */
  readonly label: string | null;
  readonly capabilities: {
    readonly voice: boolean;
    readonly sms: boolean;
  };
  /** The URL the carrier sends this number's incoming calls to, or null when none. */
  readonly inboundUrl: string | null;
  /**
   * Whether a SIP trunk owns the number's routing. VoxAI does not detach a number from a
   * trunk, so `setInboundUrl` refuses it with `unsupported`.
   */
  readonly onTrunk: boolean;
};
