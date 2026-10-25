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
import { xmlTransferUrl, type TelephonyWebhookKind } from "./routes";
import type {
  IncomingCallAnswer,
  MediaEvent,
  MediaSession,
  PlaceCallParams,
  PlacedCall,
  RecordingAuthorization,
  TelephonyWebhook,
  WebhookRouting,
} from "./types";
import {
  callStatusFrom,
  decodeBase64Audio,
  encodeBase64Audio,
  fetchParsed,
  firstPresentField,
  formParamsRecord,
  isCredentialedRecordingHost,
  maxListedNumbers,
  providerRequest,
  routingFieldsSchema,
  safeJsonParse,
  type Draft,
} from "./wire";

/**
 * Plivo's voice API and the carriers that copied it.
 *
 * Vobiz runs the same API as Plivo under its own address: the same `/Account/{id}/Call/`
 * endpoints, the same XML answer documents, the same `<Stream>` element and the same
 * `playAudio` / `checkpoint` / `clearAudio` stream protocol. What differs is collected in
 * a `PlivoDialect`: where the API is, how a request authenticates, how a webhook proves
 * where it came from, and a few small wire details. Everything else lives here once, so a
 * fix to one carrier's call handling is a fix to both.
 *
 * The edges that apply to every carrier in the family:
 *
 * **8kHz linear16, not μ-law.** Declared as `audio/x-l16;rate=8000` in the XML. Cross-wiring
 * encodings yields audio that flows and is noise, with no error raised.
 *
 * **`checkpoint` / `playedStream` instead of Twilio's `mark`.** Same semantics, other names.
 *
 * **The dial returns a `request_uuid`, not a call id.** See `placeCall`.
 *
 * **`DELETE /Call/` with an empty uuid hangs up every live call on the account.** Every
 * path here that interpolates a call uuid rejects an empty one first.
 */

/** The account id and token every carrier in the family authenticates with. */
export type AccountAuth = {
  readonly authId: string;
  readonly authToken: string;
};

/** What a webhook verifier is handed. */
export type WebhookProof = {
  readonly headers: Readonly<Record<string, string>>;
  readonly url: string;
  readonly rawBody: string;
  readonly auth: AccountAuth;
};

/** What makes one carrier in the family itself. */
export type PlivoDialect = {
  readonly providerId: string;
  /** The carrier's name, for messages a user reads. */
  readonly name: string;
  /** `https://…/Account`, which the account id and the resource are appended to. */
  readonly apiBase: string;
  readonly authHeaders: (auth: AccountAuth) => Readonly<Record<string, string>>;
  /** Whether a recording URL is on the carrier's own hosts, which want its credentials. */
  readonly isRecordingHost: (hostname: string) => boolean;
  /** How a download from those hosts authenticates. */
  readonly recordingAuthorization: (auth: AccountAuth) => RecordingAuthorization;
  /** Proves a webhook came from the carrier, or says why it is refused. */
  readonly verifyWebhook: (proof: WebhookProof) => Result<void>;
  /**
   * A callback URL as the carrier is given it. Vobiz adds a token here that its webhooks
   * are verified by when they arrive unsigned; Plivo signs every webhook and leaves it.
   */
  readonly callbackUrl: (url: string, auth: AccountAuth) => string;
  /** Whether `playAudio` names the stream. Vobiz's examples do; Plivo's schema does not. */
  readonly playAudioCarriesStreamId: boolean;
  /**
   * Whether the account resource, which the credential test fetches, ends in `/`. Plivo's
   * does. Vobiz answers `/Account/{id}` at once and leaves `/Account/{id}/` hanging when a
   * key is presented, which read as "did not respond" on a key that was fine.
   */
  readonly accountUrlHasTrailingSlash: boolean;
};

/** The webhook a carrier rejected as unproven, never with the signature in its details. */
export function forbiddenWebhook(dialect: PlivoDialect, reason: string): Result<void> {
  return err(
    appError("forbidden", reason, { details: { provider: dialect.providerId }, retryable: false }),
  );
}

// -------------------------------------------------------------------------- xml

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Encodes custom parameters into `extraHeaders`.
 *
 * Null when there is nothing to send, or when it cannot be expressed: only alphanumerics are
 * allowed and the whole string is capped at 512 bytes. Dropping the attribute beats a value
 * the carrier rejects the call over; the stream URL's signed token identifies the call.
 */
function encodeExtraHeaders(customParameters?: Readonly<Record<string, string>>): string | null {
  const entries = Object.entries(customParameters ?? {});
  if (entries.length === 0) return null;

  const safe = entries.filter(
    ([name, value]) => /^[A-Za-z0-9]+$/.test(name) && /^[A-Za-z0-9]*$/.test(value),
  );
  if (safe.length === 0) return null;

  const encoded = safe.map(([name, value]) => `${name}=${value}`).join(",");
  return Buffer.byteLength(encoded, "utf8") > 512 ? null : encoded;
}

/** Reads back the `extraHeaders` attached in `streamXml`. Both separators are accepted. */
function decodeExtraHeaders(raw?: string): Readonly<Record<string, string>> | null {
  if (raw === undefined || raw === "") return null;

  const decoded = new Map<string, string>();
  for (const pair of raw.split(/[,;]/)) {
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    decoded.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  return decoded.size === 0 ? null : Object.fromEntries(decoded);
}

/**
 * The XML for a transfer redirect. `confirmSound` on a warm transfer is what gives the
 * caller audible ringback while the destination rings; a cold transfer bridges at once.
 */
export function familyTransferXml(to: string, mode: "warm" | "cold"): string {
  const dialAttributes = mode === "warm" ? ' confirmSound="ring"' : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial${dialAttributes}><Number>${escapeXml(to)}</Number></Dial></Response>`;
}

/** A number as E.164. These carriers write numbers without the `+`. */
export function familyNumberToE164(carrierNumber: string): string {
  return /^\d{7,15}$/.test(carrierNumber) ? `+${carrierNumber}` : carrierNumber;
}

// -------------------------------------------------------------------- schemas

const callRequestSchema = z.object({ request_uuid: z.string().min(1) });

/** The voice webhook fields read. `Event`/`CallStatus` appear depending on the callback. */
const webhookFormSchema = z.object({
  CallUUID: z.string().min(1),
  CallStatus: z.string().min(1).optional(),
  Event: z.string().optional(),
  From: z.string().optional(),
  To: z.string().optional(),
  Duration: z.coerce.number().int().min(0).optional(),
  RecordUrl: z.string().min(1).optional(),
  RecordingDuration: z.coerce.number().int().min(0).optional(),
});

type WebhookPayload = z.infer<typeof webhookFormSchema>;

/** The Record API's callback, in snake case unlike the voice webhooks. */
const recordApiCallbackSchema = z.object({
  call_uuid: z.string().min(1),
  record_url: z.string().min(1),
  recording_duration: z.coerce.number().int().min(0).optional(),
});

const callStatuses: ReadonlyMap<string, CallStatus> = new Map<string, CallStatus>([
  ["queued", "queued"],
  ["initiated", "initiated"],
  ["ringing_initiated", "initiated"],
  ["ringing", "ringing"],
  ["early_media", "ringing"],
  ["in_progress", "in_progress"],
  ["answered", "in_progress"],
  ["in_progress_answered", "in_progress"],
  ["completed", "completed"],
  ["hangup", "completed"],
  ["no_answer", "no_answer"],
  ["timeout", "no_answer"],
  ["busy", "busy"],
  ["rejected", "rejected"],
  ["declined", "rejected"],
  ["canceled", "canceled"],
  ["cancelled", "canceled"],
  ["failed", "failed"],
]);

const encodingSchema = z
  .enum(["audio/x-l16", "audio/x-mulaw"])
  .transform((value) => (value === "audio/x-l16" ? ("linear16" as const) : ("mulaw" as const)));

const startFrameSchema = z.object({
  event: z.literal("start"),
  sequenceNumber: z.number().optional(),
  start: z.object({
    callId: z.string().min(1),
    streamId: z.string().min(1),
    accountId: z.string().optional(),
    tracks: z.array(z.string()).optional(),
    mediaFormat: z.object({
      encoding: encodingSchema,
      sampleRate: z.union([z.literal(8000), z.literal(16000), z.literal(24000)]),
    }),
  }),
  extra_headers: z.string().optional(),
});

/**
 * A media frame. `timestamp` is a Unix-millisecond string on the carrier's clock rather
 * than an offset into the stream, so the session rebases it.
 */
const mediaFrameSchema = z.object({
  event: z.literal("media"),
  sequenceNumber: z.number().optional(),
  streamId: z.string().min(1),
  media: z.object({
    track: z.string().optional(),
    timestamp: z.coerce.number().min(0),
    chunk: z.number().optional(),
    payload: z.string(),
  }),
});

const dtmfFrameSchema = z.object({
  event: z.literal("dtmf"),
  sequenceNumber: z.number().optional(),
  streamId: z.string().min(1),
  dtmf: z.object({
    track: z.string().optional(),
    digit: z.string().min(1),
    timestamp: z.coerce.number().min(0).optional(),
  }),
});

/**
 * The answer to a `checkpoint`. Plivo names the stream on it and Vobiz does not, so the
 * id is optional: requiring it rejected every Vobiz echo, which left the agent "audible"
 * forever and every reply after the greeting counted as an interruption.
 */
const playedStreamFrameSchema = z.object({
  event: z.literal("playedStream"),
  sequenceNumber: z.number().optional(),
  streamId: z.string().min(1).optional(),
  name: z.string(),
});

/** The acknowledgement of a `clearAudio`. */
const clearedAudioFrameSchema = z.object({
  event: z.literal("clearedAudio"),
  sequenceNumber: z.number().optional(),
  streamId: z.string().min(1).optional(),
});

const frameSchema = z.discriminatedUnion("event", [
  startFrameSchema,
  mediaFrameSchema,
  dtmfFrameSchema,
  playedStreamFrameSchema,
  clearedAudioFrameSchema,
]);

/** A frame that parsed but carries nothing the engine acts on. */
export const ignoredFrame = Symbol("plivoFamily.ignoredFrame");

/** Outbound audio. Mutable so `streamId` is added only for a dialect that sends it. */
type PlayAudioFrame = {
  event: "playAudio";
  streamId?: string;
  media: { contentType: string; sampleRate: number; payload: string };
};

// ---------------------------------------------------------------- pagination

/** The page size both carriers' application lists accept. */
export const familyPageSize = 20;

const pageMetaSchema = z.object({ next: z.string().nullish() });

const applicationsPageSchema = z.object({
  meta: pageMetaSchema.optional(),
  objects: z.array(
    z.object({
      app_id: z.union([z.string(), z.number()]).transform(String),
      app_name: z.string(),
      answer_url: z.string().nullish(),
    }),
  ),
});

export type FamilyApplication = z.output<typeof applicationsPageSchema>["objects"][number];

const createdApplicationSchema = z.object({
  app_id: z.union([z.string(), z.number()]).transform(String),
});

/** A page of a list endpoint walked by offset until `meta.next` is null. */
export type OffsetPage<Item> = {
  readonly meta?: { readonly next?: string | null | undefined } | undefined;
  readonly objects: readonly Item[];
};

/**
 * Walks an offset-paged list until `meta.next` is null. The offset is advanced here rather
 * than following `meta.next`, so every URL sent is one this file built.
 */
export async function fetchAllPages<Item>(
  fetchPage: (offset: number) => Promise<Result<OffsetPage<Item>>>,
): Promise<Result<Item[]>> {
  const items: Item[] = [];
  for (let offset = 0; items.length < maxListedNumbers; offset += familyPageSize) {
    // eslint-disable-next-line no-await-in-loop -- the next page exists only if this one says so
    const page = await fetchPage(offset);
    if (!page.ok) return page;
    items.push(...page.value.objects);
    const next = page.value.meta?.next;
    if (next === undefined || next === null) break;
  }
  return ok(items.slice(0, maxListedNumbers));
}

/** The engine's status URL beside its incoming URL, which only differ in the last segment. */
function statusUrlBeside(incomingUrl: string): string | null {
  const suffix = "/incoming";
  const path = incomingUrl.split("?")[0] ?? incomingUrl;
  return path.endsWith(suffix) ? `${path.slice(0, -suffix.length)}/status` : null;
}

/** `voxai-engine`, or the first `voxai-engine-N` the account does not already use. */
function freeApplicationName(taken: ReadonlySet<string>): string {
  const base = "voxai-engine";
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

function statusWebhook(payload: WebhookPayload, providerStatus: string): TelephonyWebhook {
  const webhook: Draft<Extract<TelephonyWebhook, { type: "status" }>> = {
    type: "status",
    providerCallId: payload.CallUUID,
    providerStatus,
  };
  if (payload.Duration !== undefined) webhook.durationSec = payload.Duration;
  if (payload.RecordUrl !== undefined) webhook.recordingUrl = payload.RecordUrl;
  return webhook;
}

// --------------------------------------------------------------------- family

/** Everything one carrier in the family shares with the others, bound to its dialect. */
export type PlivoFamily = ReturnType<typeof plivoFamily>;

export function plivoFamily(dialect: PlivoDialect) {
  const { providerId, name } = dialect;
  const audio: AudioProfile = audioProfileFor(providerId);
  /** Fixed in the XML, because a mismatch with what is sent is transcoded silently. */
  const streamContentType = `audio/x-l16;rate=${audio.sampleRate}`;

  function readAuth(credentials: Credentials): Result<AccountAuth> {
    const authId = requireCredential(credentials, providerId, "authId");
    if (!authId.ok) return authId;
    const authToken = requireCredential(credentials, providerId, "authToken");
    if (!authToken.ok) return authToken;
    return ok({ authId: authId.value, authToken: authToken.value });
  }

  function jsonHeaders(auth: AccountAuth) {
    return { ...dialect.authHeaders(auth), "Content-Type": "application/json" };
  }

  function accountPath(auth: AccountAuth, suffix: string): string {
    return `${dialect.apiBase}/${encodeURIComponent(auth.authId)}/${suffix}`;
  }

  /** Rejects an empty call uuid before it reaches a URL; see the note at the top. */
  function requireCallUuid(providerCallId: string): Result<string> {
    if (providerCallId === "") {
      return err(
        appError(
          "invalid_input",
          `A ${name} call id is required. ${name} treats a request with no call id as an instruction to hang up every call on the account.`,
          { details: { provider: providerId }, retryable: false },
        ),
      );
    }
    return ok(providerCallId);
  }

  const credentialProbe: CredentialProbe = async ({ credentials, signal }) => {
    const auth = readAuth(credentials);
    if (!auth.ok) return auth;
    const account = accountPath(auth.value, "");
    return probeRequest({
      url: dialect.accountUrlHasTrailingSlash ? account : account.replace(/\/$/, ""),
      headers: dialect.authHeaders(auth.value),
      providerId,
      signal,
    });
  };

  function authorizeRecording(params: {
    readonly recordingUrl: string;
    readonly credentials: Credentials;
  }): Result<RecordingAuthorization> {
    const credentialed = isCredentialedRecordingHost(
      params.recordingUrl,
      providerId,
      dialect.isRecordingHost,
    );
    if (!credentialed.ok) return credentialed;
    if (!credentialed.value) return ok({ kind: "anonymous" });
    const auth = readAuth(params.credentials);
    if (!auth.ok) return auth;
    return ok(dialect.recordingAuthorization(auth.value));
  }

  /**
   * The XML for a bidirectional stream. The URL is the element's text, not an attribute.
   * `keepCallAlive` ties the call to the stream, so closing the socket ends the call, and
   * `contentType` is stated rather than left to a default whose mismatch is inaudible.
   */
  function streamXml(streamUrl: string, customParameters?: Readonly<Record<string, string>>) {
    const attributes = [
      'bidirectional="true"',
      'keepCallAlive="true"',
      `contentType="${streamContentType}"`,
    ];
    const extraHeaders = encodeExtraHeaders(customParameters);
    if (extraHeaders !== null) attributes.push(`extraHeaders="${escapeXml(extraHeaders)}"`);
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Stream ${attributes.join(" ")}>${escapeXml(streamUrl)}</Stream></Response>`;
  }

  async function answerIncoming(params: {
    readonly streamUrl: string;
    readonly customParameters?: Readonly<Record<string, string>>;
  }): Promise<Result<IncomingCallAnswer>> {
    return ok({
      kind: "respond",
      contentType: "text/xml; charset=utf-8",
      body: streamXml(params.streamUrl, params.customParameters),
    });
  }

  /**
   * Places an outbound call.
   *
   * The answer is a `request_uuid`: the real `CallUUID` does not exist until the call is
   * answered, since one request can fan out to many calls. It arrives on the media stream's
   * `start` frame, which the engine adopts as the durable id; `endCall` falls back to
   * cancelling the request for an id that never became a call.
   *
   * `answer_url` must serve XML, so it is the engine's answer endpoint rather than the
   * socket's address, which the carrier would fetch and fail on.
   */
  async function placeCall(params: PlaceCallParams): Promise<Result<PlacedCall>> {
    const auth = readAuth(params.credentials);
    if (!auth.ok) return auth;
    if (params.answerUrl === undefined) {
      return err(
        appError("invalid_input", `A ${name} call needs an answer URL that serves its XML.`, {
          details: { provider: providerId },
          retryable: false,
        }),
      );
    }

    const body: Draft<{
      to: string;
      from: string;
      answer_url: string;
      answer_method: string;
      hangup_url: string;
      hangup_method: string;
      time_limit: number;
      ring_timeout?: number;
    }> = {
      to: params.to,
      from: params.from,
      answer_url: params.answerUrl,
      answer_method: "POST",
      hangup_url: dialect.callbackUrl(params.statusCallbackUrl, auth.value),
      hangup_method: "POST",
      time_limit: params.maxDurationSec,
    };
    if (params.ringTimeoutSec !== undefined) body.ring_timeout = params.ringTimeoutSec;

    // No record flag on the dial: the engine calls `startRecording` once the call is live.
    const fired = await fetchParsed(
      callRequestSchema,
      providerRequest(
        {
          url: accountPath(auth.value, "Call/"),
          method: "POST",
          headers: jsonHeaders(auth.value),
          body: JSON.stringify(body),
          providerId,
        },
        params.signal,
      ),
      "the placed call",
    );
    if (!fired.ok) return fired;
    return ok({ providerCallId: fired.value.request_uuid });
  }

  async function deleteResource(
    auth: AccountAuth,
    path: string,
    signal?: AbortSignal,
  ): Promise<Result<void>> {
    const response = await providerFetch(
      providerRequest(
        { url: accountPath(auth, path), method: "DELETE", headers: jsonHeaders(auth), providerId },
        signal,
      ),
    );
    return response.ok ? ok(undefined) : err(response.error);
  }

  /**
   * Ends a live call, or cancels the request that would have become one. Which of the two
   * an id is depends on how far the call got, so the live call is tried first, as the case
   * costing money, then the request.
   */
  async function endCall(params: {
    readonly providerCallId: string;
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }): Promise<Result<void>> {
    const auth = readAuth(params.credentials);
    if (!auth.ok) return auth;
    const uuid = requireCallUuid(params.providerCallId);
    if (!uuid.ok) return uuid;
    const encoded = encodeURIComponent(uuid.value);

    const hungUp = await deleteResource(auth.value, `Call/${encoded}/`, params.signal);
    if (hungUp.ok) return hungUp;
    if (hungUp.error.details?.status !== 404) return hungUp;

    const cancelled = await deleteResource(auth.value, `Request/${encoded}/`, params.signal);
    if (!cancelled.ok && cancelled.error.details?.status === 404) return ok(undefined);
    return cancelled;
  }

  /**
   * Transfers a live call by redirecting the caller's leg to XML the engine serves, a
   * `<Dial>` for the destination (`familyTransferXml`).
   */
  async function transferCall(params: {
    readonly providerCallId: string;
    readonly to: string;
    readonly mode: "warm" | "cold";
    readonly engineOrigin: string;
    readonly credentials: Credentials;
    readonly signal?: AbortSignal;
  }): Promise<Result<void>> {
    const auth = readAuth(params.credentials);
    if (!auth.ok) return auth;
    const uuid = requireCallUuid(params.providerCallId);
    if (!uuid.ok) return uuid;

    const response = await providerFetch(
      providerRequest(
        {
          url: accountPath(auth.value, `Call/${encodeURIComponent(uuid.value)}/`),
          method: "POST",
          headers: jsonHeaders(auth.value),
          body: JSON.stringify({
            legs: "aleg",
            aleg_url: xmlTransferUrl(params.engineOrigin, providerId, params.to, params.mode),
            aleg_method: "GET",
          }),
          providerId,
        },
        params.signal,
      ),
    );
    return response.ok ? ok(undefined) : err(response.error);
  }

  /**
   * Starts recording a live call. `time_limit` is the call's own ceiling because the
   * default is 60 seconds, which would cut every recording off after a minute.
   */
  async function startRecording(params: {
    readonly providerCallId: string;
    readonly credentials: Credentials;
    readonly maxDurationSec: number;
    readonly callbackUrl: string;
    readonly signal?: AbortSignal;
  }): Promise<Result<void>> {
    const auth = readAuth(params.credentials);
    if (!auth.ok) return auth;
    const uuid = requireCallUuid(params.providerCallId);
    if (!uuid.ok) return uuid;

    const response = await providerFetch(
      providerRequest(
        {
          url: accountPath(auth.value, `Call/${encodeURIComponent(uuid.value)}/Record/`),
          method: "POST",
          headers: jsonHeaders(auth.value),
          body: JSON.stringify({
            time_limit: params.maxDurationSec,
            file_format: "mp3",
            callback_url: dialect.callbackUrl(params.callbackUrl, auth.value),
            callback_method: "POST",
          }),
          providerId,
        },
        params.signal,
      ),
    );
    return response.ok ? ok(undefined) : err(response.error);
  }

  function invalidWebhook(message: string, cause?: unknown): Result<TelephonyWebhook> {
    return err(
      appError("invalid_input", message, {
        details: { provider: providerId },
        retryable: false,
        cause,
      }),
    );
  }

  /** Verifies a webhook with the dialect's proof, then normalises it. */
  function parseWebhook(params: {
    readonly rawBody: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly credentials: Credentials;
    readonly url: string;
  }): Result<TelephonyWebhook> {
    const auth = readAuth(params.credentials);
    if (!auth.ok) return auth;
    const verified = dialect.verifyWebhook({
      headers: params.headers,
      url: params.url,
      rawBody: params.rawBody,
      auth: auth.value,
    });
    if (!verified.ok) return verified;

    const fields = formParamsRecord(params.rawBody);

    const recording = recordApiCallbackSchema.safeParse(fields);
    if (recording.success) {
      const webhook: Draft<Extract<TelephonyWebhook, { type: "recording_ready" }>> = {
        type: "recording_ready",
        providerCallId: recording.data.call_uuid,
        recordingUrl: recording.data.record_url,
      };
      if (recording.data.recording_duration !== undefined) {
        webhook.durationSec = recording.data.recording_duration;
      }
      return ok(webhook);
    }

    const parsed = webhookFormSchema.safeParse(fields);
    if (!parsed.success) {
      return invalidWebhook(
        `This ${name} webhook is missing the fields needed to match it to a call.`,
        parsed.error,
      );
    }
    const payload = parsed.data;

    if (payload.RecordUrl !== undefined && payload.CallStatus === undefined) {
      const webhook: Draft<Extract<TelephonyWebhook, { type: "recording_ready" }>> = {
        type: "recording_ready",
        providerCallId: payload.CallUUID,
        recordingUrl: payload.RecordUrl,
      };
      if (payload.RecordingDuration !== undefined) {
        webhook.durationSec = payload.RecordingDuration;
      }
      return ok(webhook);
    }

    // `StartApp` is the answer webhook: for an inbound call, the first we hear of it. Vobiz
    // sends `CallStatus=in-progress` with it, so it is matched by its event first.
    if (payload.Event === "StartApp" || payload.CallStatus === undefined) {
      if (payload.From === undefined || payload.To === undefined) {
        return invalidWebhook(
          `This ${name} webhook carries neither a call status nor a caller number.`,
        );
      }
      return ok({
        type: "incoming_call",
        providerCallId: payload.CallUUID,
        from: familyNumberToE164(payload.From),
        to: familyNumberToE164(payload.To),
      });
    }

    return ok(statusWebhook(payload, payload.CallStatus));
  }

  /** The routing key of an unverified webhook, read as `parseWebhook` reads it. */
  function routeWebhook(params: {
    readonly rawBody: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly endpoint: TelephonyWebhookKind;
  }): WebhookRouting | null {
    const parsed = routingFieldsSchema.safeParse(formParamsRecord(params.rawBody));
    if (!parsed.success) return null;
    const fields = parsed.data;

    if (params.endpoint === "incoming") {
      const dialled = firstPresentField(fields, ["To"]);
      return dialled === undefined
        ? null
        : { kind: "number", dialled: familyNumberToE164(dialled) };
    }
    const providerCallId = firstPresentField(fields, ["CallUUID", "call_uuid"]);
    return providerCallId === undefined ? null : { kind: "call", providerCallId };
  }

  function callStatus(providerStatus: string): CallStatus | null {
    return callStatusFrom(callStatuses, providerStatus);
  }

  function frameError(message: string, cause?: unknown): MediaEvent {
    return {
      type: "error",
      error: appError("provider_error", message, {
        details: { provider: providerId },
        retryable: false,
        cause,
      }),
    };
  }

  /**
   * Parses one media frame. `streamStartMs` rebases the carrier's Unix-millisecond
   * timestamps onto the stream; pass 0 to leave them as sent. There is no `stop` frame:
   * the socket closing is the end of the stream.
   */
  function parseFrame(
    text: string,
    format: AudioProfile = audio,
    streamStartMs = 0,
  ): MediaEvent | typeof ignoredFrame {
    const json = safeJsonParse(text);
    if (json === null) return frameError(`${name} sent a media frame that is not valid JSON.`);

    const parsed = frameSchema.safeParse(json);
    if (!parsed.success) {
      return frameError(`${name} sent a media frame in an unrecognised shape.`, parsed.error);
    }

    const frame = parsed.data;
    switch (frame.event) {
      case "start": {
        const event: Draft<Extract<MediaEvent, { type: "start" }>> = {
          type: "start",
          providerCallId: frame.start.callId,
          streamId: frame.start.streamId,
          audio: {
            encoding: frame.start.mediaFormat.encoding,
            sampleRate: frame.start.mediaFormat.sampleRate,
          },
        };
        const custom = decodeExtraHeaders(frame.extra_headers);
        if (custom !== null) event.customParameters = custom;
        return event;
      }

      case "media":
        return {
          type: "audio",
          chunk: {
            data: decodeBase64Audio(frame.media.payload),
            encoding: format.encoding,
            sampleRate: format.sampleRate,
            // Clamped at zero: a frame that predates the recorded start would otherwise
            // produce a negative offset.
            timestampMs: Math.max(0, frame.media.timestamp - streamStartMs),
          },
        };

      case "dtmf":
        return {
          type: "dtmf",
          digit: frame.dtmf.digit,
          timestampMs:
            frame.dtmf.timestamp === undefined
              ? 0
              : Math.max(0, frame.dtmf.timestamp - streamStartMs),
        };

      case "playedStream":
        return { type: "mark_reached", name: frame.name };

      case "clearedAudio":
        // A confirmation our `clearAudio` took effect, which nothing waits on.
        return ignoredFrame;
    }
  }

  function attachMediaSocket(params: {
    readonly socket: WebSocket;
    readonly signal: AbortSignal;
  }): MediaSession {
    const { socket, signal } = params;

    let streamId: string | null = null;
    let waiting: (() => void)[] = [];
    let negotiated: AudioProfile = audio;
    /** The first media frame's carrier timestamp, the origin all others are measured from. */
    let streamStartMs = 0;

    const releaseWaiting = () => {
      const waiters = waiting;
      waiting = [];
      for (const wake of waiters) wake();
    };

    const captureStreamId = (event: MessageEvent) => {
      const text = z.string().safeParse(event.data);
      if (!text.success) return;
      const frame = startFrameSchema.safeParse(safeJsonParse(text.data));
      if (!frame.success) return;
      socket.removeEventListener("message", captureStreamId);
      streamId = frame.data.start.streamId;
      negotiated = frame.data.start.mediaFormat;
      releaseWaiting();
    };
    socket.addEventListener("message", captureStreamId);
    socket.addEventListener("close", releaseWaiting);
    socket.addEventListener("error", releaseWaiting);
    signal.addEventListener("abort", releaseWaiting, { once: true });

    /** Sends a frame that names the stream, waiting for its id if it has not arrived. */
    const sendAddressed = async (build: (id: string) => string): Promise<void> => {
      if (streamId === null && !signal.aborted && socket.readyState === WebSocket.OPEN) {
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
        });
      }
      if (streamId === null || socket.readyState !== WebSocket.OPEN) return;
      socket.send(build(streamId));
    };

    const sendNow = (frame: string): Promise<void> => {
      if (socket.readyState === WebSocket.OPEN) socket.send(frame);
      return Promise.resolve();
    };

    /** `contentType` and `sampleRate` must match the audio, or it is transcoded silently. */
    const playAudioFrame = (chunk: AudioChunk, id: string | null): string => {
      const frame: PlayAudioFrame = {
        event: "playAudio",
        media: {
          contentType: chunk.encoding === "mulaw" ? "audio/x-mulaw" : "audio/x-l16",
          sampleRate: chunk.sampleRate,
          payload: encodeBase64Audio(chunk.data),
        },
      };
      if (id !== null) frame.streamId = id;
      return JSON.stringify(frame);
    };

    const events: AsyncIterable<MediaEvent> = {
      async *[Symbol.asyncIterator]() {
        for await (const message of socketMessages(socket, signal)) {
          if (message instanceof ArrayBuffer) {
            yield frameError(`${name} sent a binary frame on a text-only media stream.`);
            continue;
          }
          // Set before the first media frame is converted, or its offset is a Unix epoch.
          if (streamStartMs === 0) {
            const peeked = mediaFrameSchema.safeParse(safeJsonParse(message));
            if (peeked.success) streamStartMs = peeked.data.media.timestamp;
          }
          const event = parseFrame(message, negotiated, streamStartMs);
          if (event !== ignoredFrame) yield event;
        }
        // No `stop` frame is sent, so the socket closing is the end of the call.
        yield { type: "stop", reason: "stream_closed" };
      },
    };

    return {
      events,
      writeAudio: (chunk) =>
        dialect.playAudioCarriesStreamId
          ? sendAddressed((id) => playAudioFrame(chunk, id))
          : sendNow(playAudioFrame(chunk, null)),
      clear: () => sendAddressed((id) => JSON.stringify({ event: "clearAudio", streamId: id })),
      mark: (markName) =>
        sendAddressed((id) =>
          JSON.stringify({ event: "checkpoint", streamId: id, name: markName }),
        ),
      /** `keepCallAlive` ties the call to the stream, so closing the socket ends the call. */
      hangup: async () => {
        if (socket.readyState === WebSocket.OPEN) socket.close(1000, "hangup");
      },
      close: async () => {
        socket.removeEventListener("message", captureStreamId);
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
      },
    };
  }

  function listApplications(
    auth: AccountAuth,
    signal: AbortSignal | undefined,
  ): Promise<Result<FamilyApplication[]>> {
    return fetchAllPages((offset) =>
      fetchParsed(
        applicationsPageSchema,
        providerRequest(
          {
            url: accountPath(auth, `Application/?limit=${familyPageSize}&offset=${offset}`),
            headers: jsonHeaders(auth),
            providerId,
          },
          signal,
        ),
        "the account's applications",
      ),
    );
  }

  /**
   * The application whose `answer_url` is this URL, created when there is none. The status
   * callback rides on it as its `hangup_url`, recovered from the incoming URL.
   */
  async function applicationFor(
    auth: AccountAuth,
    url: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<string>> {
    const applications = await listApplications(auth, signal);
    if (!applications.ok) return applications;

    const answerUrl = dialect.callbackUrl(url, auth);
    const existing = applications.value.find((application) => application.answer_url === answerUrl);
    if (existing !== undefined) return ok(existing.app_id);

    const body: Draft<{
      app_name: string;
      answer_url: string;
      answer_method: "POST";
      hangup_url?: string;
      hangup_method?: "POST";
    }> = {
      app_name: freeApplicationName(
        new Set(applications.value.map((application) => application.app_name)),
      ),
      answer_url: answerUrl,
      answer_method: "POST",
    };
    const statusUrl = statusUrlBeside(url);
    if (statusUrl !== null) {
      body.hangup_url = dialect.callbackUrl(statusUrl, auth);
      body.hangup_method = "POST";
    }

    const created = await fetchParsed(
      createdApplicationSchema,
      providerRequest(
        {
          url: accountPath(auth, "Application/"),
          method: "POST",
          headers: jsonHeaders(auth),
          body: JSON.stringify(body),
          providerId,
        },
        signal,
      ),
      "the created application",
    );
    return created.ok ? ok(created.value.app_id) : created;
  }

  return {
    audio,
    credentialProbe,
    readAuth,
    jsonHeaders,
    accountPath,
    listApplications,
    applicationFor,
    parseFrame,
    adapterBase: {
      providerId,
      audio,
      placeCall,
      endCall,
      transferCall,
      startRecording,
      parseWebhook,
      routeWebhook,
      callStatus,
      authorizeRecording,
      answerIncoming,
      attachMediaSocket,
    },
  };
}
