import { createHash, createHmac } from "node:crypto";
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
  anySignatureMatches,
  basicAuthHeader,
  callStatusFrom,
  compareCodepoints,
  decodeBase64Audio,
  encodeBase64Audio,
  fetchParsed,
  firstPresentField,
  formParamsRecord,
  groupedFormParams,
  isCredentialedRecordingHost,
  maxListedNumbers,
  providerRequest,
  unsupportedOperation,
  readHeader,
  safeJsonParse,
  unverifiedFieldsSchema,
  type Draft,
} from "./wire";

/**
 * Twilio: Media Streams over WebSocket, TwiML for instructions, REST for control.
 *
 * The default provider, and the one whose behaviour shaped the `TelephonyAdapter`
 * contract. Three quirks are worth knowing before reading this file:
 *
 * **The media socket cannot hang up.** There is no hangup frame. A `<Connect><Stream>`
 * verb holds the call open for as long as the socket is, and when the socket closes
 * Twilio moves on to the next TwiML verb — of which our instruction has none, so the
 * call ends. That is why `hangup` here closes the socket rather than calling REST: it
 * needs no credentials, which a `MediaSession` does not carry.
 *
 * **Audio is addressed by `streamSid`, which arrives asynchronously.** Every frame we
 * send has to name the stream, and we only learn its id from the `start` frame. So the
 * session captures it eagerly rather than waiting for the engine to consume that frame.
 *
 * **8kHz μ-law, base64 inside JSON text frames.** Not linear16, and not binary. Twilio
 * is the only provider in the registry that streams μ-law, and handing these bytes to a
 * linear16 decoder produces audio that flows perfectly and is unintelligible, with
 * nothing raising an error.
 */

const providerId = "twilio";

/** Twilio's API version prefix, frozen at this date for well over a decade. */
const apiBase = "https://api.twilio.com/2010-04-01";

/**
 * What Twilio streams, per the registry: 8kHz μ-law.
 *
 * The default for a frame parsed outside a session. Inside one it is replaced by the
 * format the `start` frame actually declared, which is the value that matters.
 */
const twilioAudio: AudioProfile = audioProfileFor(providerId);

/**
 * Twilio's cap on inline TwiML in a REST parameter.
 *
 * Worth checking rather than discovering: over the limit Twilio rejects the call with a
 * generic 400, and our stream URL carries a signed token whose length we do not control.
 */
const maxInlineTwimlLength = 4000;

// ------------------------------------------------------------------ credentials

type TwilioAuth = {
  readonly accountSid: string;
  readonly authToken: string;
};

/** Reads both credentials, reporting the first missing one. */
function readAuth(credentials: Credentials): Result<TwilioAuth> {
  const accountSid = requireCredential(credentials, providerId, "accountSid");
  if (!accountSid.ok) return accountSid;
  const authToken = requireCredential(credentials, providerId, "authToken");
  if (!authToken.ok) return authToken;
  return ok({ accountSid: accountSid.value, authToken: authToken.value });
}

function readHeaders(auth: TwilioAuth) {
  return { Authorization: basicAuthHeader(auth.accountSid, auth.authToken) };
}

/** Twilio serves recordings from its API hosts, behind the account's basic auth. */
function authorizeRecording(params: {
  readonly recordingUrl: string;
  readonly credentials: Credentials;
}): Result<RecordingAuthorization> {
  const credentialed = isCredentialedRecordingHost(
    params.recordingUrl,
    providerId,
    (hostname) => hostname === "api.twilio.com" || hostname.endsWith(".twilio.com"),
  );
  if (!credentialed.ok) return credentialed;
  if (!credentialed.value) return ok({ kind: "anonymous" });
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;
  return ok({ kind: "header", authorization: readHeaders(auth.value).Authorization });
}

function writeHeaders(auth: TwilioAuth) {
  return {
    Authorization: basicAuthHeader(auth.accountSid, auth.authToken),
    "Content-Type": "application/x-www-form-urlencoded",
  };
}

function accountPath(auth: TwilioAuth, suffix: string): string {
  return `${apiBase}/Accounts/${encodeURIComponent(auth.accountSid)}/${suffix}`;
}

/**
 * Twilio's credential probe: fetches the account itself, which also proves the SID and
 * the token belong together rather than merely both being well formed.
 */
export const twilioCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const auth = readAuth(credentials);
  if (!auth.ok) return auth;

  return probeRequest({
    url: `${apiBase}/Accounts/${encodeURIComponent(auth.value.accountSid)}.json`,
    headers: readHeaders(auth.value),
    providerId,
    signal,
  });
};

// ------------------------------------------------------------------------ twiml

/**
 * Escapes text for XML.
 *
 * Hand-rolled rather than a dependency because only two kinds of value reach TwiML
 * here: a URL and the caller's own custom parameters. Both go into attributes, and a
 * stream URL always contains a `&` — the signed token is a query parameter — which
 * unescaped makes Twilio reject the document with a generic parse failure.
 */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * The TwiML that opens a bidirectional media stream to us.
 *
 * `<Connect>` rather than `<Start>`. `<Start>` forks a copy of the audio and lets the
 * call continue to the next verb, which is right for passive transcription and useless
 * for an agent: it is one-way. `<Connect>` hands the call to the stream and makes it
 * two-way, which is the only form that lets us send audio back.
 *
 * Nothing follows `</Connect>`, deliberately. When the socket closes Twilio looks for a
 * next verb and, finding none, hangs up — which is what makes `MediaSession.hangup`
 * work without credentials.
 */
function streamTwiml(
  streamUrl: string,
  customParameters?: Readonly<Record<string, string>>,
): string {
  const parameters = Object.entries(customParameters ?? {})
    .map(([name, value]) => `<Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><Stream url="${escapeXml(streamUrl)}">${parameters}</Stream></Connect></Response>`;
}

// -------------------------------------------------------------------- dialling

/**
 * The part of a Twilio call resource we depend on.
 *
 * Deliberately narrow: Twilio returns thirty-odd fields and adds more over time, so a
 * schema that demanded an exact shape would break on an addition.
 */
const callResourceSchema = z.object({ sid: z.string().min(1) });

/**
 * Places an outbound call, carrying the stream instruction inline.
 *
 * Inline `Twiml` rather than a `Url` pointing back at our own webhook. A `Url` would
 * make Twilio fetch instructions from us after the callee answers, which adds a round
 * trip at the exact moment the caller is already listening, and puts a
 * signature-verified webhook on the critical path of every outbound call. The webhook
 * path still exists for inbound calls, where there is no request to attach TwiML to.
 */
async function placeCall(params: PlaceCallParams): Promise<Result<PlacedCall>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const twiml = streamTwiml(params.streamUrl);
  if (twiml.length > maxInlineTwimlLength) {
    return err(
      appError(
        "invalid_input",
        `The media stream URL is too long to send inline: it produces ${twiml.length} characters of TwiML against Twilio's ${maxInlineTwimlLength} limit.`,
        { details: { provider: providerId, twimlLength: twiml.length }, retryable: false },
      ),
    );
  }

  const body = new URLSearchParams({
    To: params.to,
    From: params.from,
    Twiml: twiml,
    StatusCallback: params.statusCallbackUrl,
    StatusCallbackMethod: "POST",
    // The provider-side backstop from `PlaceCallParams`: a bug in our engine must not
    // be able to hold a line open indefinitely.
    TimeLimit: String(params.maxDurationSec),
    Record: String(params.record),
  });

  // Appended one at a time rather than comma-joined: Twilio reads `StatusCallbackEvent`
  // as a repeated parameter and ignores a comma-separated string, which silently leaves
  // us subscribed to only the default `completed` event.
  for (const event of ["initiated", "ringing", "answered", "completed"]) {
    body.append("StatusCallbackEvent", event);
  }
  if (params.ringTimeoutSec !== undefined) {
    body.set("Timeout", String(params.ringTimeoutSec));
  }

  const call = await fetchParsed(
    callResourceSchema,
    providerRequest(
      {
        url: accountPath(auth.value, "Calls.json"),
        method: "POST",
        headers: writeHeaders(auth.value),
        body: body.toString(),
        providerId,
      },
      params.signal,
    ),
    "the placed call",
  );
  if (!call.ok) return call;

  return ok({ providerCallId: call.value.sid });
}

/**
 * Updates a live call, which is how both hangup and transfer work.
 *
 * Twilio models "end this call" and "run different instructions" as the same POST to
 * the call resource, so both share this.
 */
async function updateCall(
  auth: TwilioAuth,
  providerCallId: string,
  fields: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<Result<void>> {
  const response = await providerFetch(
    providerRequest(
      {
        url: accountPath(auth, `Calls/${encodeURIComponent(providerCallId)}.json`),
        method: "POST",
        headers: writeHeaders(auth),
        body: new URLSearchParams(fields).toString(),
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
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const result = await updateCall(
    auth.value,
    params.providerCallId,
    // Note: a POST with `Status=completed`, not a DELETE. `DELETE` on a call resource
    // deletes the *record* and leaves the call up, which is a memorable way to lose a
    // call's history while still paying for the minutes.
    { Status: "completed" },
    params.signal,
  );

  // A call that has already ended is the outcome this asked for. Twilio answers 404 for
  // an unknown SID, and treating that as a failure makes the engine retry a hangup that
  // already happened.
  if (!result.ok && result.error.details?.status === 404) return ok(undefined);
  return result;
}

/**
 * Transfers a live call by redirecting it into a `<Dial>`.
 *
 * The modes differ in one attribute, and the difference is what the caller hears when
 * nobody picks up. `answerOnBridge="true"` keeps the caller on the original leg hearing
 * real ringback until a human accepts, so a transfer to a phone that rings out leaves
 * them where they were; without it Twilio bridges immediately and a failed transfer
 * drops the caller into silence.
 *
 * Neither mode announces the caller to the destination before bridging. Twilio can do
 * that — a `url` on `<Number>` runs TwiML for the called party only — but it needs a
 * second TwiML endpoint of ours, and `transferCall` carries no URL to point at. Worth
 * widening this signature for if a customer wants a genuinely announced handoff.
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

  const dialAttributes = params.mode === "warm" ? ' answerOnBridge="true"' : "";
  const twiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Dial${dialAttributes}>${escapeXml(params.to)}</Dial></Response>`;

  return updateCall(auth.value, params.providerCallId, { Twiml: twiml }, params.signal);
}

// -------------------------------------------------------------------- webhooks

/**
 * Rebuilds Twilio's signature over a form-encoded request.
 *
 * The algorithm: take the full request URL, then append each POST parameter as its key
 * immediately followed by its value with no separator, in ascending key order, then
 * HMAC-SHA1 with the account's auth token and base64 the digest.
 *
 * Two details that are easy to get wrong and produce a mismatch with no clue why:
 *
 * - The URL must be the one Twilio actually requested, including scheme, port and query
 *   string. Behind a proxy that terminates TLS and forwards `http`, the signature will
 *   never match — which is why `parseWebhook` is given the URL rather than rebuilding
 *   it from headers it cannot trust.
 * - A repeated parameter key contributes each *distinct* value, sorted, with the key
 *   repeated before each. Twilio's own library deduplicates, so a payload with two
 *   identical values for one key signs as though it had one.
 *
 * The tests reconstruct this algorithm independently from Twilio's published steps
 * rather than calling this function, so they prove the implementation rather than
 * mirroring it.
 */
export function twilioFormSignature(url: string, rawBody: string, authToken: string): string {
  let signed = url;
  for (const [key, values] of groupedFormParams(rawBody)) {
    for (const value of [...new Set(values)].toSorted(compareCodepoints)) {
      signed += key + value;
    }
  }
  return createHmac("sha1", authToken).update(signed, "utf8").digest("base64");
}

/**
 * Verifies a signature over a JSON webhook body.
 *
 * Twilio cannot fold a JSON body into the signature the way it folds form parameters,
 * so it appends a `bodySHA256` query parameter to the URL, signs the URL with no
 * parameters at all, and expects us to check the body against that hash separately.
 * Both halves are required: verifying only the signature leaves the body unauthenticated
 * even though the request appears signed, which is the more dangerous of the two
 * failures because it looks like it is working.
 */
function verifyJsonWebhook(
  url: string,
  rawBody: string,
  authToken: string,
  provided: string,
): boolean {
  const expected = createHmac("sha1", authToken).update(url, "utf8").digest("base64");
  if (!anySignatureMatches(expected, provided)) return false;

  const declared = new URL(url).searchParams.get("bodySHA256");
  if (declared === null) return false;

  const actual = createHash("sha256").update(rawBody, "utf8").digest("hex");
  // Compared with the same constant-time helper as the signature: this hash is the only
  // thing standing between a verified URL and an attacker-chosen body.
  return anySignatureMatches(actual, declared);
}

/**
 * Twilio's voice webhook payloads, as far as we read them.
 *
 * One schema with optional fields rather than a discriminated union, because Twilio does
 * not tag these: an inbound call and a status callback are distinguished only by which
 * fields are present. `CallStatus` is absent on the initial inbound request and present
 * on every status callback, which is the discriminator used below.
 */
const webhookFormSchema = z.object({
  CallSid: z.string().min(1),
  CallStatus: z.string().min(1).optional(),
  From: z.string().optional(),
  To: z.string().optional(),
  CallDuration: z.coerce.number().int().min(0).optional(),
  RecordingUrl: z.string().min(1).optional(),
  RecordingDuration: z.coerce.number().int().min(0).optional(),
});

type WebhookPayload = z.infer<typeof webhookFormSchema>;

/** Builds the `status` variant, attaching only the optional fields Twilio actually sent. */
function statusWebhook(payload: WebhookPayload, providerStatus: string): TelephonyWebhook {
  const webhook: Draft<Extract<TelephonyWebhook, { type: "status" }>> = {
    type: "status",
    providerCallId: payload.CallSid,
    // Passed through unmapped: what "completed" means depends on the status the call was
    // already in, and only the engine knows that.
    providerStatus,
  };
  if (payload.CallDuration !== undefined) webhook.durationSec = payload.CallDuration;
  if (payload.RecordingUrl !== undefined) webhook.recordingUrl = payload.RecordingUrl;
  return webhook;
}

function recordingWebhook(payload: WebhookPayload, recordingUrl: string): TelephonyWebhook {
  const webhook: Draft<Extract<TelephonyWebhook, { type: "recording_ready" }>> = {
    type: "recording_ready",
    providerCallId: payload.CallSid,
    recordingUrl,
  };
  if (payload.RecordingDuration !== undefined) webhook.durationSec = payload.RecordingDuration;
  return webhook;
}

/** The `forbidden` an unverified webhook gets, with no detail an attacker could use. */
function rejectWebhook(reason: string): Result<TelephonyWebhook> {
  return err(
    appError("forbidden", reason, {
      // No signature goes in here, expected or provided: `details` is logged and
      // returned over the API, and the expected value is enough to forge the next
      // request.
      details: { provider: providerId },
      retryable: false,
    }),
  );
}

/**
 * Verifies a Twilio webhook and normalises it.
 *
 * Order is load-bearing: the signature is checked before anything in the body is looked
 * at, so an unsigned malformed payload is rejected as `forbidden` rather than parsed and
 * reported as `invalid_input`. The second would tell an attacker their unsigned request
 * reached our schema, and how it failed.
 *
 * There is no unsigned fallback. This endpoint has to be public for Twilio to reach it,
 * and trusting an unsigned request turns it into an open relay for placing calls on the
 * workspace's account.
 */
function parseWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly credentials: Credentials;
  readonly url: string;
}): Result<TelephonyWebhook> {
  const authToken = requireCredential(params.credentials, providerId, "authToken");
  if (!authToken.ok) return authToken;

  const provided = readHeader(params.headers, "X-Twilio-Signature");
  if (provided === undefined) {
    return rejectWebhook("This request is missing its X-Twilio-Signature header.");
  }

  // Twilio posts `application/x-www-form-urlencoded` for voice webhooks, and JSON only
  // where an account has opted into it. The content type decides which signing scheme
  // applies, and the two are not interchangeable.
  const contentType = readHeader(params.headers, "Content-Type") ?? "";
  const isJson = contentType.includes("application/json");

  const verified = isJson
    ? verifyJsonWebhook(params.url, params.rawBody, authToken.value, provided)
    : anySignatureMatches(
        twilioFormSignature(params.url, params.rawBody, authToken.value),
        provided,
      );

  if (!verified) {
    return rejectWebhook("The X-Twilio-Signature header does not match this request.");
  }

  const fields = isJson ? safeJsonParse(params.rawBody) : formParamsRecord(params.rawBody);
  const parsed = webhookFormSchema.safeParse(fields);
  if (!parsed.success) {
    return err(
      appError(
        "invalid_input",
        "This Twilio webhook is missing the fields needed to match it to a call.",
        { details: { provider: providerId }, retryable: false, cause: parsed.error },
      ),
    );
  }

  const payload = parsed.data;

  // A recording callback is the only payload carrying a recording URL with no call
  // status, so it is tested before the status branch rather than inside it.
  if (payload.CallStatus === undefined && payload.RecordingUrl !== undefined) {
    return ok(recordingWebhook(payload, payload.RecordingUrl));
  }

  if (payload.CallStatus === undefined) {
    if (payload.From === undefined || payload.To === undefined) {
      return err(
        appError(
          "invalid_input",
          "This Twilio webhook has no call status and no caller number, so it cannot be routed to an agent.",
          { details: { provider: providerId }, retryable: false },
        ),
      );
    }
    return ok({
      type: "incoming_call",
      providerCallId: payload.CallSid,
      from: payload.From,
      to: payload.To,
    });
  }

  return ok(statusWebhook(payload, payload.CallStatus));
}

// ------------------------------------------------------------ routing and status

/**
 * The routing key of an unverified webhook, read with `parseWebhook`'s own content-type
 * rule: an incoming call's `To`, a status change's `CallSid`.
 */
function routeWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly endpoint: TelephonyWebhookKind;
}): WebhookRouting | null {
  const contentType = readHeader(params.headers, "Content-Type") ?? "";
  const parsed = unverifiedFieldsSchema.safeParse(
    contentType.includes("application/json")
      ? safeJsonParse(params.rawBody)
      : formParamsRecord(params.rawBody),
  );
  if (!parsed.success) return null;
  const fields = parsed.data;

  if (params.endpoint === "incoming") {
    const dialled = firstPresentField(fields, ["To"]);
    return dialled === undefined ? null : { kind: "number", dialled };
  }
  const providerCallId = firstPresentField(fields, ["CallSid"]);
  return providerCallId === undefined ? null : { kind: "call", providerCallId };
}

/**
 * Twilio's call statuses, keyed in normalised form.
 *
 * The generic labels beyond Twilio's documented `CallStatus` values (`early_media`,
 * `hangup`, `declined`, `cancelled`, ...) date from the engine's first commit, written when
 * Twilio and Plivo were the only carriers and shared one table. They stay here, and in
 * Plivo's copy, so moving the table into the adapters changes no behavior.
 */
const twilioCallStatuses: ReadonlyMap<string, CallStatus> = new Map<string, CallStatus>([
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

function callStatus(providerStatus: string): CallStatus | null {
  return callStatusFrom(twilioCallStatuses, providerStatus);
}

// ---------------------------------------------------------------- media frames

/**
 * Twilio's declared encodings, mapped onto ours.
 *
 * Read from the `start` frame rather than assumed from the registry. The registry says
 * what Twilio streams in general; this says what it negotiated for this call. They agree
 * almost always, and the almost is worth catching, because a mismatch is inaudible right
 * up until someone plays back a recording of noise.
 */
const twilioEncodingSchema = z
  .enum(["audio/x-mulaw", "audio/x-l16"])
  .transform((value) => (value === "audio/x-mulaw" ? ("mulaw" as const) : ("linear16" as const)));

const mediaFormatSchema = z.object({
  encoding: twilioEncodingSchema,
  sampleRate: z.union([z.literal(8000), z.literal(16000), z.literal(24000)]),
  channels: z.number().int().min(1).optional(),
});

const startFrameSchema = z.object({
  event: z.literal("start"),
  streamSid: z.string().min(1),
  start: z.object({
    streamSid: z.string().min(1),
    callSid: z.string().min(1),
    accountSid: z.string().optional(),
    tracks: z.array(z.string()).optional(),
    customParameters: z.record(z.string(), z.string()).optional(),
    mediaFormat: mediaFormatSchema,
  }),
});

/**
 * Twilio's media frame. Every numeric field arrives as a string.
 *
 * `timestamp` is milliseconds of audio since the stream opened, not a wall clock, which
 * is what makes it usable for aligning a transcript against a recording. `chunk` is a
 * sequence counter we do not read: a gap in it means frames were lost, and there is
 * nothing the engine could do about that after the fact.
 */
const mediaFrameSchema = z.object({
  event: z.literal("media"),
  streamSid: z.string().min(1),
  media: z.object({
    track: z.string().optional(),
    chunk: z.string().optional(),
    timestamp: z.coerce.number().min(0),
    payload: z.string(),
  }),
});

const dtmfFrameSchema = z.object({
  event: z.literal("dtmf"),
  streamSid: z.string().min(1),
  dtmf: z.object({ track: z.string().optional(), digit: z.string().min(1) }),
});

const markFrameSchema = z.object({
  event: z.literal("mark"),
  streamSid: z.string().min(1),
  mark: z.object({ name: z.string() }),
});

const stopFrameSchema = z.object({
  event: z.literal("stop"),
  streamSid: z.string().min(1),
  stop: z.object({ callSid: z.string().optional(), accountSid: z.string().optional() }).optional(),
});

/** Twilio's handshake frame. Carries nothing we need, and must not read as an error. */
const connectedFrameSchema = z.object({
  event: z.literal("connected"),
  protocol: z.string().optional(),
  version: z.string().optional(),
});

const twilioFrameSchema = z.discriminatedUnion("event", [
  connectedFrameSchema,
  startFrameSchema,
  mediaFrameSchema,
  dtmfFrameSchema,
  markFrameSchema,
  stopFrameSchema,
]);

/**
 * A frame that parsed but carries nothing for the engine, such as the handshake.
 *
 * A sentinel rather than `null` so that "Twilio said something we do not act on" cannot be
 * confused with "nothing was returned", and exported so a caller can tell the two apart by
 * identity rather than by inspecting the value's type.
 */
export const ignoredFrame = Symbol("twilio.ignoredFrame");

/**
 * Parses one Twilio media frame.
 *
 * Pure, and exported for the tests: this is the function that turns a provider's wire
 * format into something the engine acts on, and it needs no socket to exercise.
 *
 * Returns the `ignoredFrame` symbol for the `connected` handshake, which is real and
 * carries nothing — distinct from an unparseable frame, which becomes an `error` event
 * so that a changed frame shape surfaces as a validated failure rather than flowing on
 * as `undefined`.
 */
export function parseTwilioFrame(
  text: string,
  audio: AudioProfile = twilioAudio,
): MediaEvent | typeof ignoredFrame {
  const json = safeJsonParse(text);
  if (json === null) {
    return {
      type: "error",
      error: appError("provider_error", "Twilio sent a media frame that is not valid JSON.", {
        details: { provider: providerId },
        retryable: false,
      }),
    };
  }

  const parsed = twilioFrameSchema.safeParse(json);
  if (!parsed.success) {
    return {
      type: "error",
      error: appError("provider_error", "Twilio sent a media frame in an unrecognised shape.", {
        details: { provider: providerId },
        retryable: false,
        // The frame itself is not attached: a media frame's payload is call audio, and
        // `cause` reaches the logs.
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
        providerCallId: frame.start.callSid,
        streamId: frame.streamSid,
        audio: {
          encoding: frame.start.mediaFormat.encoding,
          sampleRate: frame.start.mediaFormat.sampleRate,
        },
      };
      // Twilio omits `customParameters` entirely when the TwiML carried none, and an
      // explicit `undefined` is not the same as an absent key here.
      if (frame.start.customParameters !== undefined) {
        event.customParameters = frame.start.customParameters;
      }
      return event;
    }

    case "media":
      return {
        type: "audio",
        chunk: {
          data: decodeBase64Audio(frame.media.payload),
          // Media frames restate no format, so the profile comes from the caller: the
          // session passes the one the `start` frame declared, which is what makes a
          // call that negotiated something other than the registry default decode
          // correctly rather than as noise.
          encoding: audio.encoding,
          sampleRate: audio.sampleRate,
          timestampMs: frame.media.timestamp,
        },
      };

    case "dtmf":
      // Twilio reports no timestamp on DTMF. Reading the clock here would place the
      // keypress at the moment we processed it rather than the moment it happened, which
      // on a buffered stream is a different part of the timeline from the audio around
      // it — so zero, which the engine reads as "unknown", is the honest value.
      return { type: "dtmf", digit: frame.dtmf.digit, timestampMs: 0 };

    case "mark":
      return { type: "mark_reached", name: frame.mark.name };

    case "stop":
      return { type: "stop" };
  }
}

// --------------------------------------------------------------- media session

/** Twilio's frame for outbound audio: base64 μ-law, no container or header. */
function outboundMediaFrame(streamSid: string, chunk: AudioChunk): string {
  return JSON.stringify({
    event: "media",
    streamSid,
    media: { payload: encodeBase64Audio(chunk.data) },
  });
}

/**
 * Attaches a Twilio media socket.
 *
 * The `streamSid` requirement is why this is not a thin wrapper around
 * `socketMessages`. Every outbound frame has to name the stream, the id arrives only in
 * the `start` frame, and if `writeAudio` waited for the engine to consume that frame
 * then the first audio of every call would depend on how promptly the engine began
 * iterating. So a dedicated listener watches for `start` as it arrives and removes
 * itself once found.
 */
function attachMediaSocket(params: {
  readonly socket: WebSocket;
  readonly signal: AbortSignal;
}): MediaSession {
  const { socket, signal } = params;

  let streamSid: string | null = null;
  /** Everything blocked in `send` waiting for the stream id. */
  let waiting: (() => void)[] = [];
  /**
   * The format the `start` frame declared.
   *
   * Mutable because media frames carry no format of their own: it has to be remembered
   * from `start` and applied to every chunk after it.
   */
  let negotiated: AudioProfile = twilioAudio;

  const releaseWaiting = () => {
    const waiters = waiting;
    waiting = [];
    for (const wake of waiters) wake();
  };

  const captureStreamSid = (event: MessageEvent) => {
    // `MessageEvent.data` is `any` in the DOM lib, so it goes straight into a schema
    // rather than being narrowed by hand. A non-string arrives as a failed parse.
    const text = z.string().safeParse(event.data);
    if (!text.success) return;

    const frame = startFrameSchema.safeParse(safeJsonParse(text.data));
    if (!frame.success) return;

    socket.removeEventListener("message", captureStreamSid);
    streamSid = frame.data.streamSid;
    negotiated = frame.data.start.mediaFormat;
    releaseWaiting();
  };
  socket.addEventListener("message", captureStreamSid);

  // A socket that closes before `start` would leave a `send` awaiting forever and the
  // call's task would never finish, leaking it. Waking with the id still null makes each
  // pending send fall through to the closed-socket path in `send`.
  socket.addEventListener("close", releaseWaiting);
  socket.addEventListener("error", releaseWaiting);
  signal.addEventListener("abort", releaseWaiting, { once: true });

  /**
   * Sends a frame that must name the stream, waiting for its id if it has not arrived.
   *
   * Drops the frame rather than throwing when the socket is gone. A call that ended
   * while audio was in flight is ordinary, and these methods return `Promise<void>` with
   * no error channel — throwing would unwind the engine's pipeline over something that
   * is not a failure.
   */
  const send = async (build: (sid: string) => string): Promise<void> => {
    if (streamSid === null && !signal.aborted && socket.readyState === WebSocket.OPEN) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    if (streamSid === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(build(streamSid));
  };

  const events: AsyncIterable<MediaEvent> = {
    async *[Symbol.asyncIterator]() {
      for await (const message of socketMessages(socket, signal)) {
        if (message instanceof ArrayBuffer) {
          // Twilio's media protocol is text-only. A binary frame means we are connected
          // to something that is not Twilio, and guessing at it would hide that.
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "Twilio sent a binary frame on a text-only media stream.",
              { details: { provider: providerId }, retryable: false },
            ),
          };
          continue;
        }

        const event = parseTwilioFrame(message, negotiated);
        if (event !== ignoredFrame) yield event;
      }
    },
  };

  return {
    events,
    writeAudio: (chunk) => send((sid) => outboundMediaFrame(sid, chunk)),
    /**
     * Discards audio Twilio has buffered but not yet played.
     *
     * The half of barge-in that cancelling synthesis cannot cover: by the time the caller
     * interrupts, hundreds of milliseconds of the agent's speech are already sitting in
     * Twilio's playback buffer, and without this they play out over the interruption.
     */
    clear: () => send((sid) => JSON.stringify({ event: "clear", streamSid: sid })),
    /**
     * Queues a named marker behind the audio already sent.
     *
     * Twilio echoes it back as a `mark` frame once everything queued before it has
     * played, which is the only signal that the caller actually heard something.
     *
     * Two edges the engine should know about: a `clear` flushes all pending marks back
     * immediately, and a mark sent while nothing is queued returns at once. So
     * `mark_reached` means "nothing queued ahead of this any more" rather than strictly
     * "played" — which is the same thing for barge-in purposes, since either way there
     * is no longer agent audio in flight.
     */
    mark: (name) =>
      send((sid) => JSON.stringify({ event: "mark", streamSid: sid, mark: { name } })),
    /**
     * Ends the call by closing the socket.
     *
     * There is no hangup frame in the Media Streams protocol. Closing the socket ends the
     * `<Connect><Stream>` verb and, because `streamTwiml` puts nothing after it, Twilio
     * has no next instruction and hangs up. Doing this over REST would be more explicit
     * but needs credentials a `MediaSession` does not hold.
     */
    hangup: async () => {
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, "hangup");
    },
    close: async () => {
      socket.removeEventListener("message", captureStreamSid);
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    },
  };
}

// --------------------------------------------------------------------- numbers

/*
  https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource

  Twilio keeps the voice webhook on the number itself, so listing reads `voice_url` and
  pointing writes `VoiceUrl`. A number with `voice_application_sid` or `trunk_sid` set
  ignores `voice_url`, so such a number reports no inbound URL: its calls go elsewhere.

  Pointing a number at the engine also clears `VoiceApplicationSid`, because the user asked
  VoxAI to answer it and the application would otherwise keep winning. A number on an
  Elastic SIP trunk is refused instead: the trunk is shared infrastructure the user set up
  deliberately, and detaching it from VoxAI could break their other routing.
*/

const twilioOrigin = "https://api.twilio.com";

const incomingNumberSchema = z.object({
  sid: z.string().min(1),
  phone_number: z.string().min(1),
  friendly_name: z.string().nullish(),
  voice_url: z.string().nullish(),
  voice_application_sid: z.string().nullish(),
  trunk_sid: z.string().nullish(),
  capabilities: z.object({ voice: z.boolean().optional(), sms: z.boolean().optional() }).optional(),
});

const incomingNumbersPageSchema = z.object({
  incoming_phone_numbers: z.array(incomingNumberSchema),
  next_page_uri: z.string().nullish(),
});

function nonEmpty(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === "" ? null : value;
}

function numberPath(auth: TwilioAuth, providerNumberId: string): string {
  return accountPath(auth, `IncomingPhoneNumbers/${encodeURIComponent(providerNumberId)}.json`);
}

async function listNumbers(params: {
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<readonly CarrierNumber[]>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const numbers: CarrierNumber[] = [];
  let url: string | null = accountPath(auth.value, "IncomingPhoneNumbers.json?PageSize=1000");

  while (url !== null && numbers.length < maxListedNumbers) {
    // eslint-disable-next-line no-await-in-loop -- each page names the next
    const page = await fetchParsed(
      incomingNumbersPageSchema,
      providerRequest({ url, headers: readHeaders(auth.value), providerId }, params.signal),
      "the account's phone numbers",
    );
    if (!page.ok) return page;

    for (const entry of page.value.incoming_phone_numbers) {
      const onTrunk = nonEmpty(entry.trunk_sid) !== null;
      const routedElsewhere = onTrunk || nonEmpty(entry.voice_application_sid) !== null;
      numbers.push({
        phoneNumber: entry.phone_number,
        providerNumberId: entry.sid,
        label: nonEmpty(entry.friendly_name),
        capabilities: {
          voice: entry.capabilities?.voice ?? true,
          sms: entry.capabilities?.sms ?? false,
        },
        inboundUrl: routedElsewhere ? null : nonEmpty(entry.voice_url),
        onTrunk,
      });
    }

    const next = nonEmpty(page.value.next_page_uri);
    url = next === null ? null : `${twilioOrigin}${next}`;
  }

  return ok(numbers.slice(0, maxListedNumbers));
}

async function setInboundUrl(params: {
  readonly credentials: Credentials;
  readonly providerNumberId: string;
  readonly url: string | null;
  readonly signal?: AbortSignal;
}): Promise<Result<void>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  let body = new URLSearchParams({ VoiceUrl: "" });
  if (params.url !== null) {
    const current = await fetchParsed(
      incomingNumberSchema,
      providerRequest(
        {
          url: numberPath(auth.value, params.providerNumberId),
          headers: readHeaders(auth.value),
          providerId,
        },
        params.signal,
      ),
      "the phone number",
    );
    if (!current.ok) return current;
    if (nonEmpty(current.value.trunk_sid) !== null) {
      return err(
        unsupportedOperation(
          providerId,
          "An Elastic SIP trunk owns this number's routing. Remove the number from the trunk in the Twilio console first.",
        ),
      );
    }
    body = new URLSearchParams({
      VoiceUrl: params.url,
      VoiceMethod: "POST",
      VoiceApplicationSid: "",
    });
  }

  const response = await providerFetch(
    providerRequest(
      {
        url: numberPath(auth.value, params.providerNumberId),
        method: "POST",
        headers: writeHeaders(auth.value),
        body: body.toString(),
        providerId,
      },
      params.signal,
    ),
  );
  return response.ok ? ok(undefined) : err(response.error);
}

// ----------------------------------------------------------------- the adapter

export const twilioAdapter: TelephonyAdapter = {
  providerId,
  audio: twilioAudio,
  placeCall,
  endCall,
  transferCall,
  parseWebhook,
  routeWebhook,
  callStatus,
  authorizeRecording,
  answerIncoming: async (params) =>
    ok({
      kind: "respond",
      contentType: "text/xml; charset=utf-8",
      body: streamTwiml(params.streamUrl, params.customParameters),
    }),
  attachMediaSocket,
  listNumbers,
  setInboundUrl,
};
