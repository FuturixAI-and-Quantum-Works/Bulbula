import { verify } from "node:crypto";
import {
  appError,
  audioProfileFor,
  err,
  ok,
  type AudioProfile,
  type CallStatus,
  type Result,
} from "@voxai/core";
import { z } from "zod";
import { providerFetch, requireCredential, socketMessages } from "../http";
import { probeRequest, type CredentialProbe } from "../probe";
import type { AudioChunk, Credentials } from "../types";
import type { TelephonyWebhookKind } from "./routes";
import type {
  CarrierNumber,
  IncomingCallAnswer,
  MediaEvent,
  MediaSession,
  PlaceCallParams,
  PlacedCall,
  RecordingAuthorization,
  TelephonyAdapter,
  TelephonyWebhook,
  WebhookRouting,
} from "./types";
import {
  callStatusFrom,
  decodeBase64Audio,
  encodeBase64Audio,
  fetchParsed,
  firstPresentField,
  isCredentialedRecordingHost,
  maxListedNumbers,
  providerRequest,
  readHeader,
  safeJsonParse,
  unsupportedOperation,
  unverifiedFieldsSchema,
  type Draft,
} from "./wire";

/**
 * Telnyx: Call Control over JSON, Ed25519-signed webhooks, streaming over WebSocket.
 *
 * Four things here work unlike the other providers, and each one is a silent failure if
 * assumed away:
 *
 * **Webhooks are signed with Ed25519, not HMAC.** Verification needs the account's public
 * key, which is not an API credential and cannot be derived from one — it is copied from
 * the Telnyx portal. Without it `parseWebhook` fails closed with a message naming the
 * field. See `parseWebhook`.
 *
 * **An inbound call is answered by command, not by the webhook response.** See
 * `answerIncoming`.
 *
 * **Bidirectional streaming defaults to mp3, which cannot carry realtime audio.** In that
 * mode Telnyx accepts one payload per second, so an agent's speech arrives in
 * one-second lumps or not at all. `stream_bidirectional_mode: "rtp"` is set explicitly on
 * every dial for that reason, and forgetting it is not a validation error — it just sounds
 * broken.
 *
 * **Three identifiers come back from a dial.** `call_control_id` is the one commands take;
 * `call_leg_id` and `call_session_id` correlate webhooks. Using the wrong one gets a 404
 * that reads like the call already ended.
 *
 * **Outbound frames carry no stream id**, unlike Twilio, and inbound frames use snake_case
 * throughout.
 *
 * Registry says linear16 at 8kHz. Telnyx calls that codec `L16` and documents it at 16kHz;
 * at 8kHz the equivalent is `PCMU`, which is μ-law and would contradict the registry. So
 * this adapter asks for `L16` and declares the sample rate explicitly rather than relying
 * on a default — see `bidirectionalCodec`.
 */

const providerId = "telnyx";

const apiBase = "https://api.telnyx.com/v2";

/** linear16 at 8kHz, per the registry. */
const telnyxAudio: AudioProfile = audioProfileFor(providerId);

/**
 * Telnyx's name for linear PCM.
 *
 * Telnyx documents `L16` at 16kHz and permits `stream_bidirectional_sampling_rate` up to
 * 48000, but the pairing with 8kHz is not one their docs spell out. It is requested anyway
 * rather than falling back to `PCMU`, because `PCMU` is μ-law: taking it would mean this
 * adapter's audio profile disagreed with the registry entry the engine reads to pick its
 * transcode path, which is the exact mismatch that produces intelligible-looking noise.
 */
const bidirectionalCodec = "L16";

// ------------------------------------------------------------------ credentials

/** The Ed25519 public key's field in the Telnyx registry entry. */
const publicKeyField = "publicKey";

type TelnyxAuth = {
  readonly apiKey: string;
  readonly connectionId: string;
};

function readAuth(credentials: Credentials): Result<TelnyxAuth> {
  const apiKey = requireCredential(credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;
  const connectionId = requireCredential(credentials, providerId, "connectionId");
  if (!connectionId.ok) return connectionId;
  return ok({ apiKey: apiKey.value, connectionId: connectionId.value });
}

/** The `Authorization` value every Telnyx REST request carries. */
function bearerAuthorization(apiKey: string): string {
  return `Bearer ${apiKey}`;
}

/**
 * Telnyx's webhook recording URLs are pre-signed object-store links, and object stores
 * reject a request carrying a second auth mechanism, so only its own API host gets the key.
 */
function authorizeRecording(params: {
  readonly recordingUrl: string;
  readonly credentials: Credentials;
}): Result<RecordingAuthorization> {
  const credentialed = isCredentialedRecordingHost(
    params.recordingUrl,
    providerId,
    (hostname) => hostname === "api.telnyx.com",
  );
  if (!credentialed.ok) return credentialed;
  if (!credentialed.value) return ok({ kind: "anonymous" });
  const apiKey = requireCredential(params.credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({ kind: "header", authorization: bearerAuthorization(apiKey.value) });
}

function jsonHeaders(apiKey: string) {
  return {
    Authorization: bearerAuthorization(apiKey),
    "Content-Type": "application/json",
  };
}

/**
 * Telnyx's credential probe: one page of the account's numbers. `page[size]=1`,
 * percent-encoded, because Telnyx pages its collections and one row is enough to prove
 * the key is accepted. Requires only the API key, not `readAuth`'s connection id.
 */
export const telnyxCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    url: `${apiBase}/phone_numbers?page%5Bsize%5D=1`,
    headers: { Authorization: bearerAuthorization(apiKey.value) },
    providerId,
    signal,
  });
};

// -------------------------------------------------------------------- dialling

/**
 * What a dial returns.
 *
 * All three identifiers are required fields in Telnyx's schema, and all three are kept in
 * the parse even though only `call_control_id` is used — a response missing one means we
 * are not talking to the API we think we are.
 */
const dialResponseSchema = z.object({
  data: z.object({
    call_control_id: z.string().min(1),
    call_leg_id: z.string().min(1),
    call_session_id: z.string().min(1),
  }),
});

/** The media stream fields, shared by the dial and by `streaming_start` on an inbound call. */
function streamParams(streamUrl: string) {
  return {
    stream_url: streamUrl,
    // Only the caller's audio. `both_tracks` would stream the agent's own speech back to
    // us, which the transcriber would then hear as the caller talking.
    stream_track: "inbound_track",
    // The load-bearing one: the default is `mp3`, capped at one payload per second, which
    // cannot carry conversational audio.
    stream_bidirectional_mode: "rtp",
    stream_bidirectional_codec: bidirectionalCodec,
    stream_bidirectional_sampling_rate: telnyxAudio.sampleRate,
  };
}

async function placeCall(params: PlaceCallParams): Promise<Result<PlacedCall>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const body: Draft<{
    to: string;
    from: string;
    connection_id: string;
    webhook_url: string;
    webhook_url_method: string;
    stream_url: string;
    stream_track: string;
    stream_bidirectional_mode: string;
    stream_bidirectional_codec: string;
    stream_bidirectional_sampling_rate: number;
    time_limit_secs: number;
    timeout_secs?: number;
    record?: string;
  }> = {
    to: params.to,
    from: params.from,
    connection_id: auth.value.connectionId,
    webhook_url: params.statusCallbackUrl,
    webhook_url_method: "POST",
    ...streamParams(params.streamUrl),
    time_limit_secs: params.maxDurationSec,
  };
  if (params.ringTimeoutSec !== undefined) body.timeout_secs = params.ringTimeoutSec;
  // `record-from-answer` is the only value Telnyx accepts, so recording is on or absent
  // rather than a boolean.
  if (params.record) body.record = "record-from-answer";

  const dialled = await fetchParsed(
    dialResponseSchema,
    providerRequest(
      {
        url: `${apiBase}/calls`,
        method: "POST",
        headers: jsonHeaders(auth.value.apiKey),
        body: JSON.stringify(body),
        providerId,
      },
      params.signal,
    ),
    "the placed call",
  );
  if (!dialled.ok) return dialled;

  // `call_control_id`, not `call_leg_id`: it is the one every subsequent command takes, and
  // it encodes the routing that keeps command latency low.
  return ok({ providerCallId: dialled.value.data.call_control_id });
}

/** Issues a Call Control command against a live call. */
async function command(
  apiKey: string,
  callControlId: string,
  action: string,
  body: Readonly<Record<string, string | number | boolean>>,
  signal?: AbortSignal,
): Promise<Result<void>> {
  const response = await providerFetch(
    providerRequest(
      {
        url: `${apiBase}/calls/${encodeURIComponent(callControlId)}/actions/${action}`,
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(body),
        providerId,
      },
      signal,
    ),
  );
  return response.ok ? ok(undefined) : err(response.error);
}

async function endCall(params: {
  readonly providerCallId: string;
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<void>> {
  const apiKey = requireCredential(params.credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;

  const result = await command(apiKey.value, params.providerCallId, "hangup", {}, params.signal);

  // A call Telnyx no longer knows about has already ended, which is what was asked for.
  if (!result.ok && result.error.details?.status === 404) return ok(undefined);
  return result;
}

/**
 * Transfers a live call.
 *
 * Telnyx's transfer is a real command rather than a document redirect, so both modes are
 * one request. The difference between them is `park_after_unbridge`: on a warm transfer the
 * original leg is parked if the destination hangs up, so the caller comes back to the agent
 * instead of being dropped. A cold transfer lets the leg end with the destination.
 */
async function transferCall(params: {
  readonly providerCallId: string;
  readonly to: string;
  readonly mode: "warm" | "cold";
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<void>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  // Built as two literals rather than a mutated record so the shape stays inferred.
  const body =
    params.mode === "warm" ? { to: params.to, park_after_unbridge: true } : { to: params.to };

  return command(auth.value.apiKey, params.providerCallId, "transfer", body, params.signal);
}

/**
 * Answers an inbound call, then starts its media stream.
 *
 * Telnyx reads nothing from a webhook's response, so an inbound call stays parked until it is
 * answered by command. Streaming is its own command rather than stream fields on `answer`,
 * because `stream_bidirectional_sampling_rate` is documented on `streaming_start` only:
 * https://developers.telnyx.com/api-reference/call-commands/answer-call
 * https://developers.telnyx.com/api-reference/call-commands/streaming-start
 *
 * Each command carries a fixed `command_id`. Telnyx ignores a repeated `command_id` on the same
 * call, so a retried webhook does not answer or stream twice.
 *
 * `customParameters` is not forwarded: the stream URL already carries the call id, and
 * `parseTelnyxFrame` reads nothing else from the `start` frame.
 */
async function answerIncoming(params: {
  readonly providerCallId: string;
  readonly streamUrl: string;
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<IncomingCallAnswer>> {
  const apiKey = requireCredential(params.credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;

  const answered = await command(
    apiKey.value,
    params.providerCallId,
    "answer",
    { command_id: "voxai-answer" },
    params.signal,
  );
  if (!answered.ok) return answered;

  const streaming = await command(
    apiKey.value,
    params.providerCallId,
    "streaming_start",
    { ...streamParams(params.streamUrl), command_id: "voxai-stream" },
    params.signal,
  );
  if (!streaming.ok) return streaming;

  return ok({ kind: "acknowledge" });
}

// -------------------------------------------------------------------- webhooks

/**
 * How far out of date a webhook's timestamp may be, in seconds.
 *
 * A signature stays valid forever, so without this a captured webhook can be replayed
 * indefinitely — a recorded "call answered" event replayed later is enough to corrupt a
 * call's billing record. Five minutes matches Telnyx's own SDK.
 */
const replayWindowSec = 300;

/**
 * Verifies a Telnyx webhook and normalises it.
 *
 * Ed25519 over `timestamp + "|" + rawBody`, using the account's public key from the Telnyx
 * portal. Three things are checked, and all three are required:
 *
 * 1. The public key is present. It is not an API credential and cannot be derived from one,
 *    so its absence is `credential_missing` naming the field rather than a signature
 *    failure — the user has to go and copy it.
 * 2. The signature verifies over the exact body bytes. Hence `rawBody`.
 * 3. The timestamp is recent. Ed25519 signatures do not expire, so this is the only thing
 *    preventing replay.
 */
function parseWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly credentials: Credentials;
  readonly url: string;
}): Result<TelephonyWebhook> {
  const publicKey = requireCredential(params.credentials, providerId, publicKeyField);
  if (!publicKey.ok) {
    return err(
      appError(
        "credential_missing",
        "Telnyx webhooks cannot be verified without the webhook public key, which is separate from the API key. Copy it from Keys & Credentials → Public Key in the Telnyx portal into Connections → Telnyx → Webhook public key.",
        { details: { provider: providerId, field: publicKeyField }, retryable: false },
      ),
    );
  }

  const signature = readHeader(params.headers, "telnyx-signature-ed25519");
  const timestamp = readHeader(params.headers, "telnyx-timestamp");
  if (signature === undefined || timestamp === undefined) {
    return err(
      appError("forbidden", "This request is missing its Telnyx signature headers.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const verified = verifyEd25519(`${timestamp}|${params.rawBody}`, signature, publicKey.value);
  if (!verified) {
    return err(
      appError("forbidden", "The Telnyx signature does not match this request.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const sentAtSec = Number(timestamp);
  if (!Number.isFinite(sentAtSec)) {
    return err(
      appError("forbidden", "This Telnyx webhook's timestamp is not a number.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }
  const ageSec = Math.abs(Date.now() / 1000 - sentAtSec);
  if (ageSec > replayWindowSec) {
    return err(
      appError(
        "forbidden",
        `This Telnyx webhook is ${Math.round(ageSec)} seconds old, outside the ${replayWindowSec}-second replay window.`,
        { details: { provider: providerId, ageSec: Math.round(ageSec) }, retryable: false },
      ),
    );
  }

  const parsed = webhookSchema.safeParse(safeJsonParse(params.rawBody));
  if (!parsed.success) {
    return err(
      appError(
        "invalid_input",
        "This Telnyx webhook is missing the fields needed to match it to a call.",
        { details: { provider: providerId }, retryable: false, cause: parsed.error },
      ),
    );
  }

  return normaliseWebhook(parsed.data.data);
}

/**
 * Verifies an Ed25519 signature, returning false rather than throwing.
 *
 * `crypto.verify` throws on a malformed key or signature, and an attacker controls the
 * signature — so an exception here would turn a bad signature into a 500 rather than a
 * rejection, and a crash loop is a denial of service on the webhook endpoint.
 *
 * No `timingSafeEqual`: Ed25519 verification is not a comparison against a secret. The
 * public key is public, and the verification is constant-time by construction.
 */
function verifyEd25519(signedPayload: string, signature: string, publicKeyBase64: string): boolean {
  try {
    const keyBytes = Buffer.from(publicKeyBase64, "base64");
    // Telnyx publishes a raw 32-byte key; anything else means the wrong value was pasted
    // in, which is worth failing on rather than letting `createPublicKey` guess.
    if (keyBytes.length !== 32) return false;

    // Node needs a key object rather than raw bytes, and the shortest route from 32 raw
    // bytes to one is the DER prefix for an Ed25519 SubjectPublicKeyInfo.
    const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), keyBytes]);

    return verify(
      null,
      Buffer.from(signedPayload, "utf8"),
      { key: der, format: "der", type: "spki" },
      Buffer.from(signature, "base64"),
    );
  } catch {
    return false;
  }
}

/**
 * Telnyx's webhook envelope.
 *
 * Every event is `{ data: { event_type, payload } }`, which is the one thing Telnyx is
 * consistent about — unlike Twilio and Plivo, the event kind is tagged rather than inferred
 * from which fields are present.
 */
const webhookSchema = z.object({
  data: z.object({
    event_type: z.string().min(1),
    payload: z.object({
      call_control_id: z.string().min(1).optional(),
      call_leg_id: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      direction: z.string().optional(),
      // On a hangup event; Telnyx reports duration on recordings rather than calls.
      hangup_cause: z.string().optional(),
      recording_urls: z
        .object({ mp3: z.string().optional(), wav: z.string().optional() })
        .optional(),
      public_recording_urls: z
        .object({ mp3: z.string().optional(), wav: z.string().optional() })
        .optional(),
      duration_millis: z.coerce.number().min(0).optional(),
    }),
  }),
});

type TelnyxEvent = z.infer<typeof webhookSchema>["data"];

/**
 * How a Telnyx `hangup_cause` ended the call, in the status words the engine maps.
 *
 * Telnyx tags its events rather than reporting a call status, and a hangup's outcome is in
 * its cause. Only `normal_clearing` appears in this repo's fixtures; the other causes are
 * Telnyx's documented values for an unanswered call. A cause missing here falls back to
 * `completed`, the meaning the engine already gives a bare `hangup`.
 */
const hangupStatuses: ReadonlyMap<string, string> = new Map([
  ["normal_clearing", "completed"],
  ["user_busy", "busy"],
  ["busy", "busy"],
  ["no_answer", "no_answer"],
  ["timeout", "no_answer"],
  ["call_rejected", "rejected"],
  ["originator_cancel", "canceled"],
]);

/**
 * A Telnyx event as the status the engine maps, as Exotel's adapter does for its
 * `answered` event.
 *
 * `call.initiated` is left as its event type, which the engine ignores: by the time it
 * arrives the call row is already `initiated` from placing it, and mapping it could only move
 * a call that has since been answered back to `initiated` if the events arrive out of order.
 * Every other event type passes through unchanged and changes nothing.
 */
function telnyxStatus(event: TelnyxEvent): string {
  switch (event.event_type) {
    case "call.answered":
      return "answered";
    case "call.hangup": {
      const cause = event.payload.hangup_cause?.toLowerCase();
      return (cause === undefined ? undefined : hangupStatuses.get(cause)) ?? "completed";
    }
    default:
      return event.event_type;
  }
}

function normaliseWebhook(event: TelnyxEvent): Result<TelephonyWebhook> {
  const callId = event.payload.call_control_id;
  if (callId === undefined) {
    return err(
      appError("invalid_input", "This Telnyx webhook carries no call control id.", {
        details: { provider: providerId, eventType: event.event_type },
        retryable: false,
      }),
    );
  }

  if (event.event_type === "call.recording.saved") {
    const url =
      event.payload.recording_urls?.mp3 ??
      event.payload.recording_urls?.wav ??
      event.payload.public_recording_urls?.mp3 ??
      event.payload.public_recording_urls?.wav;
    if (url === undefined) {
      return err(
        appError("invalid_input", "This Telnyx recording webhook carries no recording URL.", {
          details: { provider: providerId },
          retryable: false,
        }),
      );
    }
    const webhook: Draft<Extract<TelephonyWebhook, { type: "recording_ready" }>> = {
      type: "recording_ready",
      providerCallId: callId,
      recordingUrl: url,
    };
    if (event.payload.duration_millis !== undefined) {
      webhook.durationSec = Math.round(event.payload.duration_millis / 1000);
    }
    return ok(webhook);
  }

  // Telnyx also sends `call.initiated` for calls we dial, with `direction: "outgoing"`. Only
  // the incoming one is a call to answer; the outgoing one is a status change.
  if (
    event.event_type === "call.initiated" &&
    event.payload.direction === "incoming" &&
    event.payload.from !== undefined &&
    event.payload.to !== undefined
  ) {
    return ok({
      type: "incoming_call",
      providerCallId: callId,
      from: event.payload.from,
      to: event.payload.to,
    });
  }

  // Everything else is a status change, translated to the status words the engine maps.
  // Passing `call.hangup` through raw matched nothing, so no Telnyx call ever reached a
  // terminal status from its webhooks.
  return ok({
    type: "status",
    providerCallId: callId,
    providerStatus: telnyxStatus(event),
  });
}

// ------------------------------------------------------------ routing and status

/** Telnyx's envelope, as far as routing needs it. `parseWebhook` reads the whole of it. */
const unverifiedEnvelopeSchema = z.object({
  data: z.object({ payload: unverifiedFieldsSchema }),
});

/**
 * The routing key of an unverified webhook, read from the JSON envelope's `data.payload` as
 * `parseWebhook` reads it: an incoming call's `to`, a status change's `call_control_id`.
 * Never `call_leg_id`: `placeCall` stores the call control id, so a leg id would match
 * nothing.
 */
function routeWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly endpoint: TelephonyWebhookKind;
}): WebhookRouting | null {
  const envelope = unverifiedEnvelopeSchema.safeParse(safeJsonParse(params.rawBody));
  if (!envelope.success) return null;
  const fields = envelope.data.data.payload;

  if (params.endpoint === "incoming") {
    const dialled = firstPresentField(fields, ["to"]);
    return dialled === undefined ? null : { kind: "number", dialled };
  }
  const providerCallId = firstPresentField(fields, ["call_control_id"]);
  return providerCallId === undefined ? null : { kind: "call", providerCallId };
}

/**
 * The status words `telnyxStatus` emits, keyed in normalised form. Every other event type,
 * `call.initiated` included, changes nothing.
 */
const telnyxCallStatuses: ReadonlyMap<string, CallStatus> = new Map<string, CallStatus>([
  ["answered", "in_progress"],
  ["completed", "completed"],
  ["busy", "busy"],
  ["no_answer", "no_answer"],
  ["rejected", "rejected"],
  ["canceled", "canceled"],
]);

function callStatus(providerStatus: string): CallStatus | null {
  return callStatusFrom(telnyxCallStatuses, providerStatus);
}

// ---------------------------------------------------------------- media frames

/**
 * Telnyx's RTP payload codecs, mapped onto ours.
 *
 * `PCMU` is μ-law; `L16` is linear PCM. Anything else Telnyx might negotiate is rejected
 * rather than guessed at, because a wrong guess here is the inaudible-failure case.
 */
const telnyxEncodingSchema = z
  .enum(["PCMU", "L16"])
  .transform((value) => (value === "PCMU" ? ("mulaw" as const) : ("linear16" as const)));

const startFrameSchema = z.object({
  event: z.literal("start"),
  // A string, not a number, on every Telnyx frame.
  sequence_number: z.string().optional(),
  stream_id: z.string().min(1),
  start: z.object({
    call_control_id: z.string().min(1),
    call_session_id: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    media_format: z.object({
      encoding: telnyxEncodingSchema,
      sample_rate: z.union([z.literal(8000), z.literal(16000), z.literal(24000)]),
      channels: z.number().int().min(1).optional(),
    }),
  }),
});

const mediaFrameSchema = z.object({
  event: z.literal("media"),
  sequence_number: z.string().optional(),
  stream_id: z.string().min(1),
  media: z.object({
    track: z.string().optional(),
    chunk: z.string().optional(),
    timestamp: z.coerce.number().min(0),
    payload: z.string(),
  }),
});

const dtmfFrameSchema = z.object({
  event: z.literal("dtmf"),
  sequence_number: z.string().optional(),
  stream_id: z.string().min(1),
  occurred_at: z.string().optional(),
  dtmf: z.object({ digit: z.string().min(1) }),
});

const markFrameSchema = z.object({
  event: z.literal("mark"),
  sequence_number: z.string().optional(),
  stream_id: z.string().min(1),
  mark: z.object({ name: z.string() }),
});

const stopFrameSchema = z.object({
  event: z.literal("stop"),
  sequence_number: z.string().optional(),
  stream_id: z.string().min(1),
  stop: z.object({ call_control_id: z.string().optional() }).optional(),
});

const connectedFrameSchema = z.object({
  event: z.literal("connected"),
  version: z.string().optional(),
});

/**
 * Telnyx's own error frame, which neither Twilio nor Plivo has.
 *
 * Worth surfacing verbatim: `100004 invalid_media` means we sent something that was not
 * base64, and `100005 rate_limit_reached` almost always means the stream is in mp3 mode
 * rather than rtp, which is the mistake this adapter exists to prevent.
 */
const errorFrameSchema = z.object({
  event: z.literal("error"),
  stream_id: z.string().optional(),
  payload: z.object({
    code: z.coerce.number().optional(),
    title: z.string().optional(),
    detail: z.string().optional(),
  }),
});

const telnyxFrameSchema = z.discriminatedUnion("event", [
  connectedFrameSchema,
  startFrameSchema,
  mediaFrameSchema,
  dtmfFrameSchema,
  markFrameSchema,
  stopFrameSchema,
  errorFrameSchema,
]);

export const ignoredFrame = Symbol("telnyx.ignoredFrame");

/**
 * Parses one Telnyx media frame.
 *
 * Pure and exported for the tests. Note the ordering caveat Telnyx documents: media frames
 * are not guaranteed to arrive in order, and `chunk` is the field for reordering them. This
 * does not reorder — at 20ms per frame the reordering buffer would cost more latency than
 * the occasional swapped frame costs quality — but that is a decision, not an oversight.
 */
export function parseTelnyxFrame(
  text: string,
  audio: AudioProfile = telnyxAudio,
): MediaEvent | typeof ignoredFrame {
  const json = safeJsonParse(text);
  if (json === null) {
    return {
      type: "error",
      error: appError("provider_error", "Telnyx sent a media frame that is not valid JSON.", {
        details: { provider: providerId },
        retryable: false,
      }),
    };
  }

  const parsed = telnyxFrameSchema.safeParse(json);
  if (!parsed.success) {
    return {
      type: "error",
      error: appError("provider_error", "Telnyx sent a media frame in an unrecognised shape.", {
        details: { provider: providerId },
        retryable: false,
        cause: parsed.error,
      }),
    };
  }

  const frame = parsed.data;
  switch (frame.event) {
    case "connected":
      return ignoredFrame;

    case "start": {
      const event: Draft<Extract<MediaEvent, { type: "start" }>> = {
        type: "start",
        providerCallId: frame.start.call_control_id,
        streamId: frame.stream_id,
        audio: {
          encoding: frame.start.media_format.encoding,
          sampleRate: frame.start.media_format.sample_rate,
        },
      };
      if (frame.start.from !== undefined) event.from = frame.start.from;
      if (frame.start.to !== undefined) event.to = frame.start.to;
      return event;
    }

    case "media":
      return {
        type: "audio",
        chunk: {
          data: decodeBase64Audio(frame.media.payload),
          encoding: audio.encoding,
          sampleRate: audio.sampleRate,
          timestampMs: frame.media.timestamp,
        },
      };

    case "dtmf":
      // `occurred_at` is an ISO timestamp on the telephony engine's clock, not an offset
      // into the stream, so it cannot be used as one. Zero means unknown.
      return { type: "dtmf", digit: frame.dtmf.digit, timestampMs: 0 };

    case "mark":
      return { type: "mark_reached", name: frame.mark.name };

    case "stop":
      return { type: "stop" };

    case "error": {
      const title = frame.payload.title ?? "unknown error";
      const detail = frame.payload.detail;
      const code = frame.payload.code;
      const errorDetails: Draft<{ provider: string; code?: number }> = { provider: providerId };
      if (code !== undefined) errorDetails.code = code;
      return {
        type: "error",
        error: appError(
          "provider_error",
          detail === undefined
            ? `Telnyx reported a stream error: ${title}.`
            : `Telnyx reported a stream error: ${title} — ${detail}`,
          { details: errorDetails, retryable: code === 100005 },
        ),
      };
    }
  }
}

// --------------------------------------------------------------- media session

/**
 * Telnyx's outbound audio frame.
 *
 * No `stream_id`: the socket is the context, unlike Twilio. The payload is a raw RTP
 * payload without headers, base64 encoded — which is what `stream_bidirectional_mode: "rtp"`
 * means, and why the mp3 default had to be overridden at dial time.
 */
function outboundMediaFrame(chunk: AudioChunk): string {
  return JSON.stringify({ event: "media", media: { payload: encodeBase64Audio(chunk.data) } });
}

function attachMediaSocket(params: {
  readonly socket: WebSocket;
  readonly signal: AbortSignal;
}): MediaSession {
  const { socket, signal } = params;

  let negotiated: AudioProfile = telnyxAudio;

  // Only the audio format has to be captured ahead of the consumer: every outbound frame
  // is addressed by the socket rather than a stream id, so nothing has to wait for `start`.
  const captureFormat = (event: MessageEvent) => {
    const text = z.string().safeParse(event.data);
    if (!text.success) return;
    const frame = startFrameSchema.safeParse(safeJsonParse(text.data));
    if (!frame.success) return;
    socket.removeEventListener("message", captureFormat);
    negotiated = {
      encoding: frame.data.start.media_format.encoding,
      sampleRate: frame.data.start.media_format.sample_rate,
    };
  };
  socket.addEventListener("message", captureFormat);

  const send = (frame: string): Promise<void> => {
    if (socket.readyState === WebSocket.OPEN) socket.send(frame);
    return Promise.resolve();
  };

  const events: AsyncIterable<MediaEvent> = {
    async *[Symbol.asyncIterator]() {
      for await (const message of socketMessages(socket, signal)) {
        if (message instanceof ArrayBuffer) {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "Telnyx sent a binary frame on a text-only media stream.",
              { details: { provider: providerId }, retryable: false },
            ),
          };
          continue;
        }
        const event = parseTelnyxFrame(message, negotiated);
        if (event !== ignoredFrame) yield event;
      }
    },
  };

  return {
    events,
    writeAudio: (chunk) => send(outboundMediaFrame(chunk)),
    /** Stops playback and empties Telnyx's queue. Also returns every pending mark. */
    clear: () => send(JSON.stringify({ event: "clear" })),
    /**
     * Queues a marker, echoed back once the audio before it finishes.
     *
     * Same semantics and same name as Twilio's, with the same two edges: a mark sent while
     * nothing is queued comes straight back, and a `clear` flushes all pending marks.
     */
    mark: (name) => send(JSON.stringify({ event: "mark", mark: { name } })),
    /**
     * Closes the socket.
     *
     * Unlike Twilio and Plivo this does *not* end the call: Telnyx keeps the call up when a
     * stream stops, so the call continues in silence. Actually hanging up needs the hangup
     * command, which needs credentials a `MediaSession` does not hold — so the engine must
     * call `endCall` for a Telnyx call rather than relying on this.
     */
    hangup: async () => {
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, "hangup");
    },
    close: async () => {
      socket.removeEventListener("message", captureFormat);
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    },
  };
}

// --------------------------------------------------------------------- numbers

/*
  https://developers.telnyx.com/api-reference/phone-number-configurations/list-phone-numbers
  https://developers.telnyx.com/api-reference/phone-number-configurations/update-a-phone-number
  https://developers.telnyx.com/api-reference/call-control-applications/retrieve-a-call-control-application

  Telnyx keeps inbound routing on a Call Control application, not on the number. A number's
  inbound URL is its application's `webhook_event_url`, and pointing a number assigns it to
  the credential's `connectionId`. The URL passed to `setInboundUrl` has nowhere to go: that
  application's own webhook decides where calls land, which the routes check reveals.
  Clearing is unsupported because what detaching a number from its connection does to its
  calls is not documented.
*/

/** Telnyx's maximum `page[size]` on the phone number list. */
const telnyxPageSize = 250;

const phoneNumbersPageSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      phone_number: z.string().min(1),
      connection_id: z.string().nullish(),
      messaging_profile_id: z.string().nullish(),
    }),
  ),
  meta: z.object({ page_number: z.number(), total_pages: z.number() }).optional(),
});

const callControlApplicationSchema = z.object({
  data: z.object({ webhook_event_url: z.string().nullish() }),
});

/** The application's webhook URL, or null when the connection is not a Call Control app. */
async function connectionWebhookUrl(
  apiKey: string,
  connectionId: string,
  signal: AbortSignal | undefined,
): Promise<Result<string | null>> {
  const application = await fetchParsed(
    callControlApplicationSchema,
    providerRequest(
      {
        url: `${apiBase}/call_control_applications/${encodeURIComponent(connectionId)}`,
        headers: jsonHeaders(apiKey),
        providerId,
      },
      signal,
    ),
    "the Call Control application",
  );
  if (!application.ok) {
    return application.error.details?.status === 404 ? ok(null) : application;
  }
  const url = application.value.data.webhook_event_url;
  return ok(url === undefined || url === null || url === "" ? null : url);
}

async function listNumbers(params: {
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<readonly CarrierNumber[]>> {
  const apiKey = requireCredential(params.credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;

  const entries: z.output<typeof phoneNumbersPageSchema>["data"] = [];
  for (let pageNumber = 1; entries.length < maxListedNumbers; pageNumber += 1) {
    const query = new URLSearchParams({
      "page[number]": String(pageNumber),
      "page[size]": String(telnyxPageSize),
    });
    // eslint-disable-next-line no-await-in-loop -- the page count is known only from a page
    const page = await fetchParsed(
      phoneNumbersPageSchema,
      providerRequest(
        {
          url: `${apiBase}/phone_numbers?${query.toString()}`,
          headers: jsonHeaders(apiKey.value),
          providerId,
        },
        params.signal,
      ),
      "the account's phone numbers",
    );
    if (!page.ok) return page;
    entries.push(...page.value.data);
    const meta = page.value.meta;
    if (meta === undefined || meta.page_number >= meta.total_pages) break;
  }

  const connectionIds = [
    ...new Set(entries.flatMap((entry) => (entry.connection_id ? [entry.connection_id] : []))),
  ];
  const webhookUrls = new Map<string, string | null>();
  const resolved = await Promise.all(
    connectionIds.map((id) => connectionWebhookUrl(apiKey.value, id, params.signal)),
  );
  for (const [index, url] of resolved.entries()) {
    if (!url.ok) return url;
    const id = connectionIds[index];
    if (id !== undefined) webhookUrls.set(id, url.value);
  }

  return ok(
    entries.slice(0, maxListedNumbers).map((entry) => ({
      phoneNumber: entry.phone_number,
      providerNumberId: entry.id,
      label: null,
      capabilities: {
        voice: true,
        sms: entry.messaging_profile_id !== undefined && entry.messaging_profile_id !== null,
      },
      inboundUrl: entry.connection_id ? (webhookUrls.get(entry.connection_id) ?? null) : null,
      onTrunk: false,
    })),
  );
}

async function setInboundUrl(params: {
  readonly credentials: Credentials;
  readonly providerNumberId: string;
  readonly url: string | null;
  readonly signal?: AbortSignal;
}): Promise<Result<void>> {
  if (params.url === null) {
    return err(
      unsupportedOperation(
        providerId,
        "Telnyx numbers stay on their Call Control application. Reassign it in the Telnyx portal.",
      ),
    );
  }

  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const response = await providerFetch(
    providerRequest(
      {
        url: `${apiBase}/phone_numbers/${encodeURIComponent(params.providerNumberId)}`,
        method: "PATCH",
        headers: jsonHeaders(auth.value.apiKey),
        body: JSON.stringify({ connection_id: auth.value.connectionId }),
        providerId,
      },
      params.signal,
    ),
  );
  return response.ok ? ok(undefined) : err(response.error);
}

// ----------------------------------------------------------------- the adapter

export const telnyxAdapter: TelephonyAdapter = {
  providerId,
  audio: telnyxAudio,
  placeCall,
  endCall,
  transferCall,
  parseWebhook,
  routeWebhook,
  callStatus,
  authorizeRecording,
  answerIncoming,
  attachMediaSocket,
  listNumbers,
  setInboundUrl,
};
