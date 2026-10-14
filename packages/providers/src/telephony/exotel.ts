import {
  appError,
  audioProfileFor,
  err,
  exotelWebhookSecretMinLength,
  ok,
  type AudioProfile,
  type CallStatus,
  type Result,
} from "@voxai/core";
import { z } from "zod";
import { requireCredential, socketMessages } from "../http";
import { probeRequest, type CredentialProbe } from "../probe";
import type { AudioChunk, Credentials } from "../types";
import type { TelephonyWebhookKind } from "./routes";
import type {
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
  basicAuthHeader,
  callStatusFrom,
  decodeBase64Audio,
  encodeBase64Audio,
  fetchParsed,
  firstPresentField,
  formParamsRecord,
  isCredentialedRecordingHost,
  providerRequest,
  readHeader,
  safeJsonParse,
  signaturesMatch,
  unverifiedFieldsSchema,
  type Draft,
} from "./wire";

/**
 * Exotel: the Voicebot applet's bidirectional WebSocket, the v1 Calls API, and webhooks
 * nobody signs.
 *
 * Checked against Exotel's docs on 2026-10-13:
 * https://developer.exotel.com/docs/agentstream/stream-voicebot-applet
 * https://developer.exotel.com/docs/agentstream/getting-started
 * https://developer.exotel.com/docs/voice-v1/api-reference/status-callback
 *
 * Five things here differ from the other carriers, and each fails quietly if assumed away:
 *
 * **Exotel signs nothing.** No signature header exists on its status callbacks or applet
 * requests. The only way to tell Exotel's requests from anyone else's is a secret only the
 * two of us know, carried in the URL: `webhookSecret` from the credentials, appended to the
 * status callback by `placeCall` and to the Voicebot applet URL by the user. `parseWebhook`
 * rejects a request without it, so a missing secret fails closed rather than open.
 *
 * **An inbound call reaches us through a flow, not a number setting.** The user adds a
 * Voicebot applet to an Exotel flow and points its URL at our incoming endpoint. Exotel
 * calls that HTTPS URL and expects `{"url": "wss://…"}` back, then opens the stream to the
 * URL we returned. That lookup is how a per-call media token gets into the stream URL; a
 * static `wss://` URL in the applet could not carry one.
 *
 * **Query strings on the stream URL are custom parameters.** Exotel allows three of them in
 * 256 characters and Pipecat's notes warn they may be stripped, so the media token cannot
 * ride there. `exotelStreamUrl` moves it into the path, which the engine also accepts.
 *
 * **Outbound audio has a minimum chunk.** Exotel distorts chunks under 3.2KB (100ms at
 * 8kHz) and requires multiples of 320 bytes, so `writeAudio` buffers rather than sending each
 * synthesiser chunk as it arrives. See `chunkAudio`.
 *
 * **Numbers arrive in Indian national format**, such as `08030752400`, rather than E.164.
 * See `exotelNumberToE164`.
 */

const providerId = "exotel";

/** linear16 at 8kHz, per the registry: Exotel's documented default for the Voicebot applet. */
const exotelAudio: AudioProfile = audioProfileFor(providerId);

/** The URL query parameter that carries the webhook secret. */
export const exotelSecretParam = "secret";

// ------------------------------------------------------------------ credentials

type ExotelAuth = {
  readonly accountSid: string;
  readonly apiKey: string;
  readonly apiToken: string;
  /** A bare host such as `api.in.exotel.com`. */
  readonly host: string;
};

/**
 * The API host from the `subdomain` field.
 *
 * Exotel shows it in several forms (`api.exotel.com`, `@api.exotel.com` from its
 * `https://key:token@host` examples, or a full URL), so each is accepted. The result must be
 * an Exotel host: these requests carry the account's API token, and a mistyped or pasted
 * value must not send it anywhere else.
 */
export function exotelApiHost(subdomain: string): Result<string> {
  const host = subdomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^@/, "")
    .replace(/\/.*$/, "");
  if (!/^[a-z0-9.-]+\.exotel\.(com|in)$/.test(host)) {
    return err(
      appError(
        "invalid_input",
        "The Exotel subdomain should be an Exotel API host such as api.in.exotel.com or api.exotel.com.",
        { details: { provider: providerId, field: "subdomain" }, retryable: false },
      ),
    );
  }
  return ok(host);
}

function readAuth(credentials: Credentials): Result<ExotelAuth> {
  const accountSid = requireCredential(credentials, providerId, "accountSid");
  if (!accountSid.ok) return accountSid;
  const apiKey = requireCredential(credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;
  const apiToken = requireCredential(credentials, providerId, "apiToken");
  if (!apiToken.ok) return apiToken;
  const subdomain = requireCredential(credentials, providerId, "subdomain");
  if (!subdomain.ok) return subdomain;
  const host = exotelApiHost(subdomain.value);
  if (!host.ok) return host;
  return ok({
    accountSid: accountSid.value,
    apiKey: apiKey.value,
    apiToken: apiToken.value,
    host: host.value,
  });
}

/**
 * Exotel serves some recordings from public object storage and others from its own hosts,
 * which take the same API key and token as `placeCall`.
 */
function authorizeRecording(params: {
  readonly recordingUrl: string;
  readonly credentials: Credentials;
}): Result<RecordingAuthorization> {
  const credentialed = isCredentialedRecordingHost(
    params.recordingUrl,
    providerId,
    (hostname) => hostname.endsWith(".exotel.com") || hostname.endsWith(".exotel.in"),
  );
  if (!credentialed.ok) return credentialed;
  if (!credentialed.value) return ok({ kind: "anonymous" });
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;
  return ok({
    kind: "header",
    authorization: basicAuthHeader(auth.value.apiKey, auth.value.apiToken),
  });
}

/**
 * The account's v1 API path. `.json` on each resource asks for JSON rather than the XML
 * Exotel returns by default.
 */
export function exotelAccountUrl(auth: Pick<ExotelAuth, "host" | "accountSid">, suffix: string) {
  return `https://${auth.host}/v1/Accounts/${encodeURIComponent(auth.accountSid)}/${suffix}`;
}

/**
 * The webhook secret, refused when shorter than `exotelWebhookSecretMinLength`.
 *
 * Shared with the credential probe, so a secret the adapter refuses is never reported
 * as verified.
 */
export function exotelWebhookSecret(credentials: Credentials): Result<string> {
  const secret = requireCredential(credentials, providerId, "webhookSecret");
  // Checked here as well as at save time, so a short secret stored before the rule
  // existed fails closed rather than authenticating guessable requests.
  if (secret.ok && secret.value.length >= exotelWebhookSecretMinLength) return secret;
  if (secret.ok) {
    return err(
      appError(
        "invalid_input",
        `The Exotel webhook secret must be at least ${exotelWebhookSecretMinLength} characters. Set a longer one in Connections → Exotel and in the Voicebot applet URL.`,
        { details: { provider: providerId, field: "webhookSecret" }, retryable: false },
      ),
    );
  }
  return err(
    appError(
      "credential_missing",
      "Exotel does not sign its webhooks, so VoxAI needs a webhook secret to tell its requests from anyone else's. Add one in Connections → Exotel.",
      { details: { provider: providerId, field: "webhookSecret" }, retryable: false },
    ),
  );
}

/**
 * Exotel's credential probe: one page of the account's call log, through the same v1 API
 * and host checks the adapter dials with, so a subdomain the adapter would refuse fails
 * here too. The webhook secret is required as well, since no call can be verified without
 * it, though only we can check it; it is checked with the adapter's own minimum length, so
 * a secret the adapter refuses never shows as verified.
 */
export const exotelCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const auth = readAuth(credentials);
  if (!auth.ok) return auth;
  const webhookSecret = exotelWebhookSecret(credentials);
  if (!webhookSecret.ok) return webhookSecret;

  return probeRequest({
    url: exotelAccountUrl(auth.value, "Calls.json?PageSize=1"),
    headers: { Authorization: basicAuthHeader(auth.value.apiKey, auth.value.apiToken) },
    providerId,
    signal,
  });
};

/** A URL with the webhook secret added to its query string. */
function withSecret(url: string, secret: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set(exotelSecretParam, secret);
  return parsed.toString();
}

// ------------------------------------------------------------------- numbers

/**
 * Exotel's number formats, rewritten as E.164.
 *
 * Exotel reports Indian numbers in national format with a trunk `0` (`08030752400`), and
 * sometimes as `91` followed by ten digits. Stored numbers are E.164, so without this an
 * inbound call to an ExoPhone never finds its workspace. Anything already carrying a `+`,
 * or not shaped like an Indian number, is returned unchanged rather than guessed at.
 */
export function exotelNumberToE164(carrierNumber: string): string {
  const trimmed = carrierNumber.trim();
  if (trimmed.startsWith("+")) return trimmed;
  const digits = trimmed.replace(/\D/g, "");
  if (/^0\d{10}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  if (/^\d{10}$/.test(digits)) return `+91${digits}`;
  return trimmed;
}

// ---------------------------------------------------------------- stream URL

/**
 * The stream URL as Exotel should receive it: the media token moved from the query string
 * into the last path segment, and any custom parameters in the query instead.
 *
 * Exotel treats the stream URL's query string as the call's custom parameters, at most three
 * pairs in 256 characters, and they come back in the `start` frame. A token there would use
 * up most of that budget and, per Pipecat's Exotel notes, may be stripped before Exotel
 * connects. The engine accepts `/media/<call id>/<token>` for this reason.
 */
export function exotelStreamUrl(
  streamUrl: string,
  customParameters?: Readonly<Record<string, string>>,
): string {
  const url = new URL(streamUrl);
  const token = url.searchParams.get("token");
  if (token !== null) {
    url.searchParams.delete("token");
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/${encodeURIComponent(token)}`;
  }

  const entries = Object.entries(customParameters ?? {}).slice(0, 3);
  const query = new URLSearchParams(entries).toString();
  // Dropped whole rather than truncated if over Exotel's limit: the parameters are a
  // convenience, and the token in the path is what identifies the call.
  if (query.length > 0 && query.length <= 256) url.search = query;
  return url.toString();
}

// -------------------------------------------------------------------- dialling

/**
 * What `Calls/connect` returns.
 *
 * `Sid` is the call's id from then on: status callbacks and the stream's `start` frame both
 * carry it as `CallSid` / `call_sid`.
 */
const connectResponseSchema = z.object({
  Call: z.object({ Sid: z.string().min(1), Status: z.string().optional() }),
});

/**
 * Places an outbound call that streams straight to us.
 *
 * Two Exotel conventions matter in the form:
 *
 * - **`From` is the number Exotel dials**, the person we are calling, and `CallerId` is the
 *   workspace's ExoPhone. This reads backwards next to every other carrier and is how
 *   Exotel's own examples write it.
 * - **`StreamUrl` with `StreamType=bidirectional`** connects the answered call to our socket
 *   with no flow in between, so an outbound call needs no Exotel app configured at all.
 *
 * Status callbacks are requested as JSON, for both the answer and the end of the call, with
 * the webhook secret in the URL because Exotel signs nothing.
 */
async function placeCall(params: PlaceCallParams): Promise<Result<PlacedCall>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;
  const secret = exotelWebhookSecret(params.credentials);
  if (!secret.ok) return secret;

  const form = new URLSearchParams();
  form.set("From", params.to);
  form.set("CallerId", params.from);
  form.set("StreamUrl", exotelStreamUrl(params.streamUrl));
  form.set("StreamType", "bidirectional");
  form.set("StatusCallback", withSecret(params.statusCallbackUrl, secret.value));
  form.set("StatusCallbackContentType", "application/json");
  form.append("StatusCallbackEvents[0]", "terminal");
  form.append("StatusCallbackEvents[1]", "answered");
  form.set("TimeLimit", String(params.maxDurationSec));
  if (params.ringTimeoutSec !== undefined) form.set("TimeOut", String(params.ringTimeoutSec));
  form.set("Record", params.record ? "true" : "false");

  const placed = await fetchParsed(
    connectResponseSchema,
    providerRequest(
      {
        url: exotelAccountUrl(auth.value, "Calls/connect.json"),
        method: "POST",
        headers: {
          Authorization: basicAuthHeader(auth.value.apiKey, auth.value.apiToken),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
        providerId,
      },
      params.signal,
    ),
    "the placed call",
  );
  if (!placed.ok) return placed;

  return ok({ providerCallId: placed.value.Call.Sid });
}

/**
 * Exotel documents no API for ending or redirecting a live call, so these fail with a
 * message saying so rather than issuing a request that only looks like one. A live call ends
 * when its media session hangs up, which closes the stream.
 */
function unsupportedCallControl(what: string): Promise<Result<void>> {
  return Promise.resolve(
    err(
      appError(
        "invalid_state",
        `Exotel has no API to ${what} a live call. Close its media stream instead, which ends the Voicebot applet.`,
        { details: { provider: providerId }, retryable: false },
      ),
    ),
  );
}

// ---------------------------------------------------------------- incoming call

/**
 * Answers the Voicebot applet's URL lookup.
 *
 * Exotel calls the applet's HTTPS URL when the call reaches the applet and connects the
 * stream to whatever `url` the JSON names. Nothing is dialled or commanded: the caller is
 * already connected, waiting on this response.
 */
function answerIncoming(params: {
  readonly streamUrl: string;
  readonly customParameters?: Readonly<Record<string, string>>;
}): Promise<Result<IncomingCallAnswer>> {
  return Promise.resolve(
    ok({
      kind: "respond",
      contentType: "application/json",
      body: JSON.stringify({ url: exotelStreamUrl(params.streamUrl, params.customParameters) }),
    }),
  );
}

// -------------------------------------------------------------------- webhooks

/**
 * The fields of an Exotel callback, as far as we read them.
 *
 * The status callback can be JSON or a form, the applet lookup is a query string, and a
 * number can arrive as a JSON number, so durations are coerced and everything else is a
 * string. `CallFrom` and `CallTo` are the applet-request spellings of `From` and `To`.
 */
const callbackSchema = z.object({
  CallSid: z.string().min(1),
  Status: z.string().min(1).optional(),
  EventType: z.string().min(1).optional(),
  From: z.string().min(1).optional(),
  To: z.string().min(1).optional(),
  CallFrom: z.string().min(1).optional(),
  CallTo: z.string().min(1).optional(),
  ConversationDuration: z.coerce.number().int().min(0).optional(),
  RecordingUrl: z.string().min(1).nullish(),
});

const jsonObjectSchema = z.record(z.string(), z.unknown());

/** The callback's fields from a JSON or form body, with `null`s and non-scalars dropped. */
function callbackFields(rawBody: string, contentType: string | undefined) {
  const isJson = contentType?.toLowerCase().includes("application/json") === true;
  if (!isJson) return formParamsRecord(rawBody);

  const parsed = jsonObjectSchema.safeParse(safeJsonParse(rawBody));
  const fields: Record<string, string | number> = {};
  if (!parsed.success) return fields;
  for (const [key, value] of Object.entries(parsed.data)) {
    const scalar = z.union([z.string(), z.number()]).safeParse(value);
    if (scalar.success) fields[key] = scalar.data;
  }
  return fields;
}

/**
 * Verifies an Exotel request and normalises it.
 *
 * Verification is the shared secret in the URL, compared in constant time, because Exotel
 * has no signature scheme to verify. The secret is per workspace and never leaves the
 * workspace's own Exotel configuration. A request without it, or with the wrong one, is
 * `forbidden` before a single field of the body is read.
 *
 * Exotel's callbacks are untagged, so presence decides the kind: a `Status` or `EventType`
 * is a status change, and a request with neither is the applet asking where to stream a call.
 */
function parseWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly credentials: Credentials;
  readonly url: string;
}): Result<TelephonyWebhook> {
  const secret = exotelWebhookSecret(params.credentials);
  if (!secret.ok) return secret;

  const provided = new URL(params.url).searchParams.get(exotelSecretParam);
  if (provided === null || !signaturesMatch(secret.value, provided)) {
    return err(
      appError(
        "forbidden",
        "This request does not carry the Exotel webhook secret. Check the secret in the Voicebot applet URL.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }

  const parsed = callbackSchema.safeParse(
    callbackFields(params.rawBody, readHeader(params.headers, "content-type")),
  );
  if (!parsed.success) {
    return err(
      appError("invalid_input", "This Exotel request carries no CallSid to match it to a call.", {
        details: { provider: providerId },
        retryable: false,
        cause: parsed.error,
      }),
    );
  }
  const fields = parsed.data;

  if (fields.Status !== undefined || fields.EventType !== undefined) {
    // The `answered` event's own `Status` is not one Exotel documents, so the event type is
    // what says the call was picked up. The terminal event's `Status` is the outcome.
    const providerStatus =
      fields.EventType === "answered" ? "answered" : (fields.Status ?? fields.EventType ?? "");
    const webhook: Draft<Extract<TelephonyWebhook, { type: "status" }>> = {
      type: "status",
      providerCallId: fields.CallSid,
      providerStatus,
    };
    if (fields.ConversationDuration !== undefined) {
      webhook.durationSec = fields.ConversationDuration;
    }
    if (fields.RecordingUrl !== undefined && fields.RecordingUrl !== null) {
      webhook.recordingUrl = fields.RecordingUrl;
    }
    return ok(webhook);
  }

  // `To` before `CallTo`, matching `routeWebhook`, which reads `To` to find the workspace:
  // the two must agree on which number was dialled.
  const from = fields.From ?? fields.CallFrom;
  const to = fields.To ?? fields.CallTo;
  if (from === undefined || to === undefined) {
    return err(
      appError(
        "invalid_input",
        "This Exotel applet request names no caller or dialled number, so it cannot be routed to an agent.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }
  return ok({
    type: "incoming_call",
    providerCallId: fields.CallSid,
    from: exotelNumberToE164(from),
    to: exotelNumberToE164(to),
  });
}

// ------------------------------------------------------------ routing and status

/**
 * The routing key of an unverified request, read through `callbackFields` exactly as
 * `parseWebhook` reads it: an incoming call's `To`, or the applet's `CallTo`, in E.164; a
 * status change's `CallSid`.
 */
function routeWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly endpoint: TelephonyWebhookKind;
}): WebhookRouting | null {
  const parsed = unverifiedFieldsSchema.safeParse(
    callbackFields(params.rawBody, readHeader(params.headers, "content-type")),
  );
  if (!parsed.success) return null;
  const fields = parsed.data;

  if (params.endpoint === "incoming") {
    const dialled = firstPresentField(fields, ["To", "CallTo"]);
    return dialled === undefined ? null : { kind: "number", dialled: exotelNumberToE164(dialled) };
  }
  const providerCallId = firstPresentField(fields, ["CallSid"]);
  return providerCallId === undefined ? null : { kind: "call", providerCallId };
}

/**
 * Exotel's documented call statuses, plus the `answered` that `parseWebhook` emits for the
 * answered event, keyed in normalised form.
 */
const exotelCallStatuses: ReadonlyMap<string, CallStatus> = new Map<string, CallStatus>([
  ["answered", "in_progress"],
  ["in_progress", "in_progress"],
  ["ringing", "ringing"],
  ["completed", "completed"],
  ["busy", "busy"],
  ["no_answer", "no_answer"],
  ["failed", "failed"],
  ["canceled", "canceled"],
]);

function callStatus(providerStatus: string): CallStatus | null {
  return callStatusFrom(exotelCallStatuses, providerStatus);
}

// ---------------------------------------------------------------- media frames

/** Exotel's documented rates, falling back to the registry's for anything else. */
function sampleRateOf(value: number | undefined): AudioProfile["sampleRate"] {
  return value === 16000 || value === 24000 || value === 8000 ? value : exotelAudio.sampleRate;
}

const startFrameSchema = z.object({
  event: z.literal("start"),
  sequence_number: z.coerce.number().optional(),
  stream_sid: z.string().min(1).optional(),
  start: z.object({
    stream_sid: z.string().min(1).optional(),
    call_sid: z.string().min(1),
    account_sid: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    custom_parameters: z.record(z.string(), z.coerce.string()).optional(),
    media_format: z
      .object({
        // Reported as the transport encoding (`base64`) rather than the sample format,
        // so it is read but not trusted: the samples are always 16-bit PCM.
        encoding: z.string().optional(),
        sample_rate: z.coerce.number().optional(),
      })
      .optional(),
  }),
});

const mediaFrameSchema = z.object({
  event: z.literal("media"),
  stream_sid: z.string().optional(),
  media: z.object({
    chunk: z.coerce.number().optional(),
    // Milliseconds from the start of the stream.
    timestamp: z.coerce.number().min(0).optional(),
    payload: z.string(),
  }),
});

const dtmfFrameSchema = z.object({
  event: z.literal("dtmf"),
  stream_sid: z.string().optional(),
  dtmf: z.object({ digit: z.coerce.string().pipe(z.string().min(1)) }),
});

const markFrameSchema = z.object({
  event: z.literal("mark"),
  stream_sid: z.string().optional(),
  mark: z.object({ name: z.string() }),
});

const stopFrameSchema = z.object({
  event: z.literal("stop"),
  stream_sid: z.string().optional(),
  stop: z.object({ reason: z.string().optional() }).optional(),
});

const connectedFrameSchema = z.object({ event: z.literal("connected") });

const exotelFrameSchema = z.discriminatedUnion("event", [
  connectedFrameSchema,
  startFrameSchema,
  mediaFrameSchema,
  dtmfFrameSchema,
  markFrameSchema,
  stopFrameSchema,
]);

export const ignoredFrame = Symbol("exotel.ignoredFrame");

/** Parses one Exotel media frame. Pure and exported for the tests. */
export function parseExotelFrame(
  text: string,
  audio: AudioProfile = exotelAudio,
): MediaEvent | typeof ignoredFrame {
  const parsed = exotelFrameSchema.safeParse(safeJsonParse(text));
  if (!parsed.success) {
    return {
      type: "error",
      error: appError("provider_error", "Exotel sent a media frame in an unrecognised shape.", {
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
        providerCallId: frame.start.call_sid,
        streamId: frame.start.stream_sid ?? frame.stream_sid ?? frame.start.call_sid,
        audio: {
          encoding: "linear16",
          sampleRate: sampleRateOf(frame.start.media_format?.sample_rate),
        },
      };
      if (frame.start.from !== undefined) event.from = exotelNumberToE164(frame.start.from);
      if (frame.start.to !== undefined) event.to = exotelNumberToE164(frame.start.to);
      if (frame.start.custom_parameters !== undefined) {
        event.customParameters = frame.start.custom_parameters;
      }
      return event;
    }

    case "media":
      return {
        type: "audio",
        chunk: {
          data: decodeBase64Audio(frame.media.payload),
          encoding: audio.encoding,
          sampleRate: audio.sampleRate,
          timestampMs: frame.media.timestamp ?? 0,
        },
      };

    case "dtmf":
      return { type: "dtmf", digit: frame.dtmf.digit, timestampMs: 0 };

    case "mark":
      return { type: "mark_reached", name: frame.mark.name };

    case "stop": {
      const event: Draft<Extract<MediaEvent, { type: "stop" }>> = { type: "stop" };
      if (frame.stop?.reason !== undefined) event.reason = frame.stop.reason;
      return event;
    }
  }
}

// --------------------------------------------------------------- media session

/** Exotel requires chunks in multiples of this many bytes: 20ms at 8kHz. */
const chunkQuantumBytes = 320;
/** Exotel distorts chunks smaller than this: 100ms at 8kHz. */
const minimumChunkBytes = 3200;
/** Well under Exotel's 100KB maximum, and a multiple of the quantum. */
const maximumChunkBytes = 32000;

/**
 * Splits buffered audio into chunks Exotel will play cleanly.
 *
 * Returns the chunks to send now and the bytes to keep for later. With `flush`, the
 * remainder is padded with silence up to the minimum chunk and sent too, which is what a
 * mark needs: the mark must follow every byte of the audio before it, and holding a partial
 * chunk back would leave the agent's last syllable unplayed until it spoke again.
 *
 * Exported for the tests.
 */
export function chunkAudio(pending: Uint8Array, flush: boolean) {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  while (pending.byteLength - offset >= minimumChunkBytes) {
    const available = pending.byteLength - offset;
    const size = Math.min(maximumChunkBytes, available - (available % chunkQuantumBytes));
    chunks.push(pending.slice(offset, offset + size));
    offset += size;
  }

  const rest = pending.slice(offset);
  if (!flush || rest.byteLength === 0) return { chunks, rest };

  // Zero bytes are silence in signed 16-bit PCM.
  const padded = new Uint8Array(minimumChunkBytes);
  padded.set(rest);
  chunks.push(padded);
  return { chunks, rest: new Uint8Array(0) };
}

/** One outbound audio chunk, addressed to the stream. */
function mediaFrame(streamSid: string, chunk: Uint8Array): string {
  return JSON.stringify({
    event: "media",
    stream_sid: streamSid,
    media: { payload: encodeBase64Audio(chunk) },
  });
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const joined = new Uint8Array(left.byteLength + right.byteLength);
  joined.set(left);
  joined.set(right, left.byteLength);
  return joined;
}

function attachMediaSocket(params: {
  readonly socket: WebSocket;
  readonly signal: AbortSignal;
}): MediaSession {
  const { socket, signal } = params;

  let streamSid: string | null = null;
  let negotiated: AudioProfile = exotelAudio;
  let waiting: (() => void)[] = [];
  /** Synthesised audio not yet sent, short of a whole chunk. */
  let pending: Uint8Array = new Uint8Array(0);

  const releaseWaiting = () => {
    const waiters = waiting;
    waiting = [];
    for (const wake of waiters) wake();
  };

  // Every outbound frame names the stream, so its id is captured as soon as `start`
  // arrives, ahead of the engine's own consumer.
  const captureStart = (event: MessageEvent) => {
    const text = z.string().safeParse(event.data);
    if (!text.success) return;
    const frame = startFrameSchema.safeParse(safeJsonParse(text.data));
    if (!frame.success) return;
    socket.removeEventListener("message", captureStart);
    streamSid = frame.data.start.stream_sid ?? frame.data.stream_sid ?? frame.data.start.call_sid;
    negotiated = {
      encoding: "linear16",
      sampleRate: sampleRateOf(frame.data.start.media_format?.sample_rate),
    };
    releaseWaiting();
  };
  socket.addEventListener("message", captureStart);
  socket.addEventListener("close", releaseWaiting);
  socket.addEventListener("error", releaseWaiting);
  signal.addEventListener("abort", releaseWaiting, { once: true });

  /** Sends frames that name the stream, waiting for its id if `start` has not arrived. */
  const sendAddressed = async (build: (sid: string) => readonly string[]): Promise<void> => {
    if (streamSid === null && !signal.aborted && socket.readyState === WebSocket.OPEN) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    const sid = streamSid;
    if (sid === null || socket.readyState !== WebSocket.OPEN) return;
    for (const frame of build(sid)) socket.send(frame);
  };

  const drain = (flush: boolean): readonly Uint8Array[] => {
    const split = chunkAudio(pending, flush);
    pending = split.rest;
    return split.chunks;
  };

  const events: AsyncIterable<MediaEvent> = {
    async *[Symbol.asyncIterator]() {
      for await (const message of socketMessages(socket, signal)) {
        if (message instanceof ArrayBuffer) {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "Exotel sent a binary frame on a text-only media stream.",
              { details: { provider: providerId }, retryable: false },
            ),
          };
          continue;
        }
        const event = parseExotelFrame(message, negotiated);
        if (event !== ignoredFrame) yield event;
      }
    },
  };

  return {
    events,
    writeAudio: (chunk: AudioChunk) => {
      pending = concatBytes(pending, chunk.data);
      const ready = drain(false);
      if (ready.length === 0) return Promise.resolve();
      return sendAddressed((sid) => ready.map((bytes) => mediaFrame(sid, bytes)));
    },
    /** Drops what we are still holding and what Exotel has queued. */
    clear: () => {
      pending = new Uint8Array(0);
      return sendAddressed((sid) => [JSON.stringify({ event: "clear", stream_sid: sid })]);
    },
    /** Flushes held audio, then queues the marker behind it. Exotel echoes it once played. */
    mark: (name) => {
      const ready = drain(true);
      return sendAddressed((sid) => [
        ...ready.map((bytes) => mediaFrame(sid, bytes)),
        JSON.stringify({ event: "mark", stream_sid: sid, mark: { name } }),
      ]);
    },
    /**
     * Closes the stream, which ends the Voicebot applet. An outbound call placed with
     * `StreamUrl` has nothing after the stream, so it ends; an inbound flow continues to its
     * next applet, which should be a hangup.
     */
    hangup: async () => {
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, "hangup");
    },
    close: async () => {
      socket.removeEventListener("message", captureStart);
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    },
  };
}

// ----------------------------------------------------------------- the adapter

/**
 * No `listNumbers` or `setInboundUrl`: Exotel's number update accepts only a flow URL and
 * its list endpoint is undocumented, so numbers are added by hand.
 */
export const exotelAdapter: TelephonyAdapter = {
  providerId,
  audio: exotelAudio,
  placeCall,
  toE164: exotelNumberToE164,
  endCall: () => unsupportedCallControl("end"),
  transferCall: () => unsupportedCallControl("transfer"),
  parseWebhook,
  routeWebhook,
  callStatus,
  authorizeRecording,
  answerIncoming,
  attachMediaSocket,
};
