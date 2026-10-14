import { createHmac } from "node:crypto";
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
import { plivoTransferUrl, type TelephonyWebhookKind } from "./routes";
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
  decodeBase64Audio,
  encodeBase64Audio,
  fetchParsed,
  firstPresentField,
  formParamsRecord,
  groupedFormParams,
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
 * Plivo: its own XML dialect, its own V3 signature scheme, linear16 audio.
 *
 * Superficially Twilio-shaped and different in every detail that matters. The four
 * differences that actually change the code:
 *
 * **8kHz linear16, not μ-law.** Declared as `audio/x-l16;rate=8000` in the XML and
 * echoed back as `audio/x-mulaw`-style content types on the wire. Cross-wiring the two
 * providers' encodings yields audio that flows and is noise, with no error raised.
 *
 * **`checkpoint` / `playedStream` instead of `mark`.** Same semantics as Twilio's mark —
 * a named marker returned once playback reaches it — under different names, and Plivo
 * additionally acknowledges a clear with `clearedAudio`, which Twilio does not.
 *
 * **Outbound frames carry no stream id.** The socket is the context, so unlike Twilio
 * there is nothing to wait for before the first audio can be sent. `clearAudio` and
 * `checkpoint` do take a `streamId`, so it is still captured.
 *
 * **`placeCall` returns a `request_uuid`, not a call id.** See `placeCall` — this one
 * leaks into how the engine correlates a call, and is the sharpest edge in this file.
 *
 * There is one more worth writing down because it costs a support ticket to discover:
 * `DELETE /Call/` with an empty uuid hangs up *every live call on the account*. Every
 * path here that interpolates a call uuid rejects an empty one first.
 */

const providerId = "plivo";

const apiBase = "https://api.plivo.com/v1/Account";

/** What Plivo streams, per the registry: 8kHz linear16. */
const plivoAudio: AudioProfile = audioProfileFor(providerId);

/**
 * The `contentType` for the `<Stream>` element and for every frame we send back.
 *
 * Plivo requires these to match what the XML declared, and mismatched audio is
 * transcoded silently rather than refused.
 */
const streamContentType = `audio/x-l16;rate=${plivoAudio.sampleRate}`;

/** The same format as the bare content type Plivo's `playAudio` frame expects. */
const playAudioContentType = "audio/x-l16";

// ------------------------------------------------------------------ credentials

type PlivoAuth = {
  readonly authId: string;
  readonly authToken: string;
};

function readAuth(credentials: Credentials): Result<PlivoAuth> {
  const authId = requireCredential(credentials, providerId, "authId");
  if (!authId.ok) return authId;
  const authToken = requireCredential(credentials, providerId, "authToken");
  if (!authToken.ok) return authToken;
  return ok({ authId: authId.value, authToken: authToken.value });
}

/** Plivo serves recordings from its own hosts (`media.plivo.com`), behind the account's basic auth. */
function authorizeRecording(params: {
  readonly recordingUrl: string;
  readonly credentials: Credentials;
}): Result<RecordingAuthorization> {
  const credentialed = isCredentialedRecordingHost(params.recordingUrl, providerId, (hostname) =>
    hostname.endsWith(".plivo.com"),
  );
  if (!credentialed.ok) return credentialed;
  if (!credentialed.value) return ok({ kind: "anonymous" });
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;
  return ok({
    kind: "header",
    authorization: basicAuthHeader(auth.value.authId, auth.value.authToken),
  });
}

function jsonHeaders(auth: PlivoAuth) {
  return {
    Authorization: basicAuthHeader(auth.authId, auth.authToken),
    "Content-Type": "application/json",
  };
}

function accountPath(auth: PlivoAuth, suffix: string): string {
  return `${apiBase}/${encodeURIComponent(auth.authId)}/${suffix}`;
}

/** Plivo's credential probe: fetches the account the auth id names, with its own token. */
export const plivoCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const auth = readAuth(credentials);
  if (!auth.ok) return auth;

  return probeRequest({
    url: accountPath(auth.value, ""),
    headers: { Authorization: basicAuthHeader(auth.value.authId, auth.value.authToken) },
    providerId,
    signal,
  });
};

/**
 * Rejects an empty call uuid before it can reach a URL.
 *
 * Not defensive clutter. `DELETE /v1/Account/{id}/Call/` with nothing after `Call/` is a
 * documented Plivo operation that disconnects every ongoing call on the account, so an
 * empty string reaching the path builder is the difference between hanging up one call
 * and hanging up a customer's entire traffic.
 */
function requireCallUuid(providerCallId: string): Result<string> {
  if (providerCallId === "") {
    return err(
      appError(
        "invalid_input",
        "A Plivo call id is required. Plivo treats a request with no call id as an instruction to hang up every call on the account.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }
  return ok(providerCallId);
}

// -------------------------------------------------------------------------- xml

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Plivo's XML for a bidirectional stream.
 *
 * The URL is the element's text content, not an attribute — the first thing that differs
 * from TwiML. Three attributes are doing real work:
 *
 * - `bidirectional="true"` makes the stream two-way. Note that it also forbids
 *   `audioTrack` being `outbound` or `both`, so the default `inbound` is the only legal
 *   value here and is left unstated.
 * - `keepCallAlive="true"` makes the stream run exclusively and holds the call for its
 *   duration, so the call does not race ahead to whatever follows.
 * - `contentType` fixes the format. Without it Plivo defaults to `audio/x-l16;rate=8000`,
 *   which happens to be what we want — but relying on a default for the one value whose
 *   mismatch is inaudible is how the noise bug gets shipped.
 *
 * Plivo has no `<Parameter>` equivalent. Custom parameters ride in `extraHeaders`, which
 * is capped at 512 bytes and restricted to alphanumerics, so anything richer has to go in
 * the signed token on the stream URL instead.
 */
function streamXml(streamUrl: string, customParameters?: Readonly<Record<string, string>>): string {
  const attributes = [
    'bidirectional="true"',
    'keepCallAlive="true"',
    `contentType="${streamContentType}"`,
  ];

  const extraHeaders = encodeExtraHeaders(customParameters);
  if (extraHeaders !== null) attributes.push(`extraHeaders="${escapeXml(extraHeaders)}"`);

  return `<?xml version="1.0" encoding="UTF-8"?><Response><Stream ${attributes.join(" ")}>${escapeXml(streamUrl)}</Stream></Response>`;
}

/**
 * Encodes custom parameters into Plivo's `extraHeaders`.
 *
 * Returns `null` when there is nothing to send, or when what we were given cannot be
 * expressed: Plivo allows only alphanumerics here and caps the whole string at 512 bytes.
 * Dropping the attribute is better than sending a value Plivo rejects the call over —
 * the parameters are a convenience, and the stream URL's signed token is what actually
 * identifies the call.
 *
 * The separator is `,`. Plivo's own documentation shows `,` on one page and `;` on
 * another, unresolved; `,` is what the XML reference uses.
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

// -------------------------------------------------------------------- dialling

/**
 * What Plivo returns when a call is fired.
 *
 * `request_uuid` identifies the *request*, not the call. See `placeCall`.
 */
const callRequestSchema = z.object({ request_uuid: z.string().min(1) });

/**
 * Places an outbound call.
 *
 * The identifier problem, which is the most important thing in this file: Plivo answers
 * with a `request_uuid`, and the real `CallUUID` does not exist yet. One request can fan
 * out to many calls, so there is nothing else it could return. The actual `CallUUID`
 * arrives later — on the ring webhook, on the answer webhook, and in the media stream's
 * `start` frame.
 *
 * So `PlacedCall.providerCallId` here holds a request uuid, and it is not interchangeable
 * with the id in a status webhook or a `start` frame. The engine has to accept the
 * `start` frame's `callId` as the durable identifier and treat this value as a
 * correlation key that is only useful until then. `endCall` cannot be called with this
 * value — Plivo has a separate endpoint for cancelling a request that has not yet become
 * a call, and `endCall` uses it when the id looks like a request uuid.
 */
async function placeCall(params: PlaceCallParams): Promise<Result<PlacedCall>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  // `answer_url` has to serve the stream XML: unlike Twilio, Plivo has no way to carry
  // inline XML on the dial request, so the webhook is unavoidably on the critical path
  // of every outbound call. Our own engine serves it from `answerIncoming`.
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
    answer_url: params.streamUrl,
    answer_method: "POST",
    hangup_url: params.statusCallbackUrl,
    hangup_method: "POST",
    time_limit: params.maxDurationSec,
  };
  if (params.ringTimeoutSec !== undefined) body.ring_timeout = params.ringTimeoutSec;

  // Recording is not requested on the dial: Plivo's call API has no record flag. The engine
  // calls `startRecording` once the stream names the live call instead.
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

/** Deletes a Plivo resource, reporting a 404 as success. */
async function deleteResource(
  auth: PlivoAuth,
  path: string,
  signal?: AbortSignal,
): Promise<Result<void>> {
  const response = await providerFetch(
    providerRequest(
      {
        url: accountPath(auth, path),
        method: "DELETE",
        headers: jsonHeaders(auth),
        providerId,
      },
      signal,
    ),
  );
  if (response.ok) return ok(undefined);
  return err(response.error);
}

/**
 * Ends a live call, or cancels the request that would have become one.
 *
 * Plivo splits what every other provider treats as one operation: a queued outbound call
 * is a *request* until it is answered, cancelled with `DELETE /Request/{uuid}`, and only
 * then a *call*, hung up with `DELETE /Call/{uuid}`. `placeCall` hands back a request
 * uuid, and the engine replaces it with the real `CallUUID` from the media stream's
 * `start` frame — so which of the two an id is depends on how far the call got, and both
 * are UUIDs, so the id itself cannot say.
 *
 * Rather than track that state (which would not survive the worker restarting, and this
 * method exists precisely for calls whose worker died), this tries the live call first and
 * falls back to cancelling the request. The order matters: hanging up a live call is the
 * urgent case, since that is the one costing money per minute.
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

  // Anything other than "no such call" is a real failure and is reported as-is; retrying
  // it as a request cancellation would replace a useful error with a confusing one.
  if (hungUp.error.details?.status !== 404) return hungUp;

  const cancelled = await deleteResource(auth.value, `Request/${encoded}/`, params.signal);
  // Neither endpoint knows this id: the call is already over, which is what was asked for.
  if (!cancelled.ok && cancelled.error.details?.status === 404) return ok(undefined);
  return cancelled;
}

/**
 * Transfers a live call.
 *
 * Plivo's transfer is a redirect rather than a bridge: it tells one leg of the call to
 * fetch fresh XML from a URL. Twilio accepts new TwiML inline on the same request, so this
 * needs something Twilio does not — an endpoint of ours that serves a `<Dial>` for a given
 * destination. `plivoTransferXml` below is the body that endpoint must return, exported so
 * the two cannot drift apart.
 *
 * `legs: "aleg"` redirects the leg named by the uuid, which is the caller. `bleg` would
 * redirect whatever that leg is bridged to, which on an agent call is us.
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

  const body = {
    legs: "aleg",
    aleg_url: plivoTransferUrl(params.engineOrigin, params.to, params.mode),
    aleg_method: "GET",
  };

  const response = await providerFetch(
    providerRequest(
      {
        url: accountPath(auth.value, `Call/${encodeURIComponent(uuid.value)}/`),
        method: "POST",
        headers: jsonHeaders(auth.value),
        body: JSON.stringify(body),
        providerId,
      },
      params.signal,
    ),
  );

  return response.ok ? ok(undefined) : err(response.error);
}

/**
 * Starts recording a live call through Plivo's Record API.
 *
 * `time_limit` is set to the call's own ceiling because Plivo's default is 60 seconds, which
 * would silently cut every recording off after the first minute. The finished recording is
 * posted to `callback_url` as `record_url` and `call_uuid`, which `parseWebhook` reads as
 * `recording_ready`.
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

  const body = {
    time_limit: params.maxDurationSec,
    file_format: "mp3",
    callback_url: params.callbackUrl,
    callback_method: "POST",
  };

  const response = await providerFetch(
    providerRequest(
      {
        url: accountPath(auth.value, `Call/${encodeURIComponent(uuid.value)}/Record/`),
        method: "POST",
        headers: jsonHeaders(auth.value),
        body: JSON.stringify(body),
        providerId,
      },
      params.signal,
    ),
  );

  return response.ok ? ok(undefined) : err(response.error);
}

/**
 * The XML a transfer redirect should be answered with.
 *
 * Exported so the engine's transfer endpoint serves exactly what this adapter's
 * `transferCall` promised, rather than the two drifting apart. `confirmSound` on a warm
 * transfer is what gives the caller audible ringback while the destination rings; a cold
 * transfer bridges immediately.
 */
export function plivoTransferXml(to: string, mode: "warm" | "cold"): string {
  const dialAttributes = mode === "warm" ? ' confirmSound="ring"' : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial${dialAttributes}><Number>${escapeXml(to)}</Number></Dial></Response>`;
}

// -------------------------------------------------------------------- webhooks

/**
 * Rebuilds Plivo's V3 signature.
 *
 * The algorithm is not what Plivo's own protocol reference suggests — that page's sample
 * signs `"GET " + uri + nonce` and would reject every valid POST. This follows Plivo's
 * SDK, which is the implementation their servers agree with:
 *
 * 1. Strip the URL to scheme, host and path, discarding the query string.
 * 2. Re-append the query parameters, sorted by key, as a real `?k=v&k=v` string.
 * 3. On a POST that has form parameters, append a literal `.`, then every form parameter
 *    as key immediately followed by value, no delimiters, sorted by key. A POST with no
 *    form parameters skips both, degenerating to the GET form.
 * 4. Append a literal `.` and the nonce.
 * 5. HMAC-SHA256 with the auth token, base64 the digest.
 *
 * The two `.` separators and the difference between GET and POST are the parts that are
 * easy to get wrong, and each produces a mismatch with no diagnostic beyond `forbidden`.
 * The tests build this string from these steps independently rather than calling this
 * function.
 */
export function plivoV3Signature(
  method: string,
  url: string,
  rawBody: string,
  nonce: string,
  authToken: string,
): string {
  const parsed = new URL(url);

  const queryEntries = [...parsed.searchParams.entries()].toSorted(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );

  let signed = `${parsed.origin}${parsed.pathname}`;

  const formParams = method.toUpperCase() === "GET" ? [] : groupedFormParams(rawBody);
  const hasFormParams = formParams.length > 0;

  if (queryEntries.length > 0 || hasFormParams) {
    signed += `?${queryEntries.map(([key, value]) => `${key}=${value}`).join("&")}`;
  }
  if (hasFormParams) {
    signed += ".";
    for (const [key, values] of formParams) {
      // Repeated keys contribute every value, sorted, with the key before each — and are
      // not deduplicated here, unlike Twilio's scheme.
      for (const value of [...values].toSorted((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      )) {
        signed += key + value;
      }
    }
  }

  signed += `.${nonce}`;

  return createHmac("sha256", authToken).update(signed, "utf8").digest("base64");
}

/**
 * Plivo's voice webhook fields, as far as we read them.
 *
 * `CallUUID` rather than Twilio's `CallSid`, and `Event`/`CallStatus` both appear
 * depending on which callback this is. As with Twilio the payload is untagged, so
 * presence is the discriminator.
 */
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

/**
 * The callback from `startRecording`, which the Record API posts in snake case rather than
 * the voice webhooks' `CallUUID` and `RecordUrl`.
 */
const recordApiCallbackSchema = z.object({
  call_uuid: z.string().min(1),
  record_url: z.string().min(1),
  recording_duration: z.coerce.number().int().min(0).optional(),
});

function rejectWebhook(reason: string): Result<TelephonyWebhook> {
  return err(
    appError("forbidden", reason, {
      // No signature or nonce in `details`: it is logged and returned over the API.
      details: { provider: providerId },
      retryable: false,
    }),
  );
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

/**
 * Verifies a Plivo webhook and normalises it.
 *
 * Both signature headers are accepted. `X-Plivo-Signature-V3` is signed with the token of
 * the account or subaccount the call belongs to, and `X-Plivo-Signature-Ma-V3` always
 * with the main account's — so a workspace holding main-account credentials for traffic
 * on a subaccount can only verify the second. Trying the specific one first and falling
 * back is what makes both configurations work; the fallback is to a *different valid
 * signature*, never to trusting an unsigned request.
 *
 * Each header may itself carry several comma-separated signatures, one per active auth
 * token, so that a token rotation does not break webhooks mid-flight.
 */
function parseWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly credentials: Credentials;
  readonly url: string;
}): Result<TelephonyWebhook> {
  const authToken = requireCredential(params.credentials, providerId, "authToken");
  if (!authToken.ok) return authToken;

  const nonce = readHeader(params.headers, "X-Plivo-Signature-V3-Nonce");
  if (nonce === undefined) {
    return rejectWebhook("This request is missing its X-Plivo-Signature-V3-Nonce header.");
  }

  const candidates = [
    readHeader(params.headers, "X-Plivo-Signature-V3"),
    readHeader(params.headers, "X-Plivo-Signature-Ma-V3"),
  ].filter((value): value is string => value !== undefined);

  if (candidates.length === 0) {
    return rejectWebhook("This request is missing its X-Plivo-Signature-V3 header.");
  }

  // Plivo posts webhooks, and the signature covers the form body; a GET would sign only
  // the query string. Every callback we register is a POST.
  const expected = plivoV3Signature("POST", params.url, params.rawBody, nonce, authToken.value);
  const verified = candidates.some((header) => anySignatureMatches(expected, header));

  if (!verified) {
    return rejectWebhook("The Plivo V3 signature does not match this request.");
  }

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
    return err(
      appError(
        "invalid_input",
        "This Plivo webhook is missing the fields needed to match it to a call.",
        { details: { provider: providerId }, retryable: false, cause: parsed.error },
      ),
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

  // `StartApp` is Plivo's answer webhook: the call is up and asking for instructions,
  // which for an inbound call is the first we hear of it.
  if (payload.Event === "StartApp" && payload.CallStatus === undefined) {
    if (payload.From === undefined || payload.To === undefined) {
      return err(
        appError(
          "invalid_input",
          "This Plivo answer webhook has no caller number, so it cannot be routed to an agent.",
          { details: { provider: providerId }, retryable: false },
        ),
      );
    }
    return ok({
      type: "incoming_call",
      providerCallId: payload.CallUUID,
      from: plivoNumberToE164(payload.From),
      to: plivoNumberToE164(payload.To),
    });
  }

  if (payload.CallStatus === undefined) {
    if (payload.From !== undefined && payload.To !== undefined) {
      return ok({
        type: "incoming_call",
        providerCallId: payload.CallUUID,
        from: plivoNumberToE164(payload.From),
        to: plivoNumberToE164(payload.To),
      });
    }
    return err(
      appError(
        "invalid_input",
        "This Plivo webhook carries neither a call status nor a caller number.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }

  return ok(statusWebhook(payload, payload.CallStatus));
}

// ------------------------------------------------------------ routing and status

/**
 * The routing key of an unverified webhook, read from the form body as `parseWebhook` reads
 * it: an incoming call's `To` in E.164, a status change's `CallUUID`, or the Record API
 * callback's `call_uuid`.
 */
function routeWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly endpoint: TelephonyWebhookKind;
}): WebhookRouting | null {
  const parsed = unverifiedFieldsSchema.safeParse(formParamsRecord(params.rawBody));
  if (!parsed.success) return null;
  const fields = parsed.data;

  if (params.endpoint === "incoming") {
    const dialled = firstPresentField(fields, ["To"]);
    return dialled === undefined ? null : { kind: "number", dialled: plivoNumberToE164(dialled) };
  }
  const providerCallId = firstPresentField(fields, ["CallUUID", "call_uuid"]);
  return providerCallId === undefined ? null : { kind: "call", providerCallId };
}

/**
 * Plivo's call statuses, keyed in normalised form. The same entries as Twilio's table, for
 * the same reason: both came from the engine's first, shared table.
 */
const plivoCallStatuses: ReadonlyMap<string, CallStatus> = new Map<string, CallStatus>([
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
  return callStatusFrom(plivoCallStatuses, providerStatus);
}

// ---------------------------------------------------------------- media frames

/**
 * Plivo's declared encodings, mapped onto ours.
 *
 * The `start` frame reports a bare content type without the `;rate=` suffix the XML uses,
 * so these are the short forms.
 */
const plivoEncodingSchema = z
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
      encoding: plivoEncodingSchema,
      sampleRate: z.union([z.literal(8000), z.literal(16000), z.literal(24000)]),
    }),
  }),
  extra_headers: z.string().optional(),
});

/**
 * Plivo's media frame.
 *
 * Two differences from Twilio worth noting in the schema. `streamId` sits at the top
 * level rather than inside `media`. And `timestamp` is a *Unix* timestamp in
 * milliseconds, a string, rather than milliseconds since the stream opened — so it cannot
 * be used as an offset directly. `startMs` in the session converts it.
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

/** Plivo's answer to a `checkpoint`: the marker has been reached. */
const playedStreamFrameSchema = z.object({
  event: z.literal("playedStream"),
  sequenceNumber: z.number().optional(),
  streamId: z.string().min(1),
  name: z.string(),
});

/** Plivo's acknowledgement of a `clearAudio`. Twilio has no equivalent. */
const clearedAudioFrameSchema = z.object({
  event: z.literal("clearedAudio"),
  sequenceNumber: z.number().optional(),
  streamId: z.string().min(1),
});

const plivoFrameSchema = z.discriminatedUnion("event", [
  startFrameSchema,
  mediaFrameSchema,
  dtmfFrameSchema,
  playedStreamFrameSchema,
  clearedAudioFrameSchema,
]);

/** A frame that parsed but carries nothing the engine acts on. */
export const ignoredFrame = Symbol("plivo.ignoredFrame");

/**
 * Parses one Plivo media frame.
 *
 * Pure and exported for the tests. `streamStartMs` converts Plivo's Unix-millisecond
 * timestamps into the stream-relative offsets `AudioChunk` requires; pass 0 to leave them
 * as sent.
 *
 * Note what is absent: Plivo sends no `stop` frame. Its protocol reference defines the
 * inbound frames as start, media, dtmf, playedStream and clearedAudio, and reports the
 * stream ending out-of-band over HTTP instead. So the socket closing is the only
 * end-of-stream signal, which the session turns into a `stop` event.
 */
export function parsePlivoFrame(
  text: string,
  audio: AudioProfile = plivoAudio,
  streamStartMs = 0,
): MediaEvent | typeof ignoredFrame {
  const json = safeJsonParse(text);
  if (json === null) {
    return {
      type: "error",
      error: appError("provider_error", "Plivo sent a media frame that is not valid JSON.", {
        details: { provider: providerId },
        retryable: false,
      }),
    };
  }

  const parsed = plivoFrameSchema.safeParse(json);
  if (!parsed.success) {
    return {
      type: "error",
      error: appError("provider_error", "Plivo sent a media frame in an unrecognised shape.", {
        details: { provider: providerId },
        retryable: false,
        cause: parsed.error,
      }),
    };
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
          encoding: audio.encoding,
          sampleRate: audio.sampleRate,
          // Plivo's timestamp is a wall clock, so it is rebased onto the stream. Clamped
          // at zero because a frame that predates the recorded start — which happens when
          // the first media frame arrives before the start frame is processed — would
          // otherwise produce a negative offset.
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
      // A confirmation that our `clearAudio` took effect. There is no `MediaEvent` for it
      // and the engine does not wait on it, so it is dropped rather than reported as an
      // unrecognised frame.
      return ignoredFrame;
  }
}

/** Reads back the `extraHeaders` we attached in `streamXml`. */
function decodeExtraHeaders(raw?: string): Readonly<Record<string, string>> | null {
  if (raw === undefined || raw === "") return null;

  const decoded: Record<string, string> = {};
  // Both separators are accepted on the way in. Plivo's docs disagree with themselves
  // about which it uses, and reading both costs nothing.
  for (const pair of raw.split(/[,;]/)) {
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    decoded[pair.slice(0, separator)] = pair.slice(separator + 1);
  }
  return Object.keys(decoded).length === 0 ? null : decoded;
}

// --------------------------------------------------------------- media session

/**
 * Plivo's outbound audio frame.
 *
 * `contentType` and `sampleRate` have to match what the `<Stream>` XML declared or Plivo
 * transcodes silently. `sampleRate` is a number here: Plivo's schema says integer while
 * one doc page shows a string, and the schema is the one their server validates against.
 *
 * No stream id, unlike Twilio — the socket is the context for `playAudio`.
 */
function playAudioFrame(chunk: AudioChunk): string {
  return JSON.stringify({
    event: "playAudio",
    media: {
      contentType: playAudioContentType,
      sampleRate: chunk.sampleRate,
      payload: encodeBase64Audio(chunk.data),
    },
  });
}

function attachMediaSocket(params: {
  readonly socket: WebSocket;
  readonly signal: AbortSignal;
}): MediaSession {
  const { socket, signal } = params;

  let streamId: string | null = null;
  let waiting: (() => void)[] = [];
  let negotiated: AudioProfile = plivoAudio;
  /**
   * The wall-clock time the stream's first media frame carried.
   *
   * Plivo timestamps media with a Unix clock rather than an offset from the start of the
   * stream, so the first frame's value becomes the origin everything else is measured
   * from. Taken from the first *media* frame rather than the `start` frame because the
   * start frame carries no timestamp at all.
   */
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

  /** Sends a frame that needs no stream id, which for Plivo is the audio path. */
  const sendNow = (frame: string): Promise<void> => {
    if (socket.readyState === WebSocket.OPEN) socket.send(frame);
    return Promise.resolve();
  };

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

  const events: AsyncIterable<MediaEvent> = {
    async *[Symbol.asyncIterator]() {
      for await (const message of socketMessages(socket, signal)) {
        if (message instanceof ArrayBuffer) {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "Plivo sent a binary frame on a text-only media stream.",
              { details: { provider: providerId }, retryable: false },
            ),
          };
          continue;
        }

        // The origin for relative timestamps has to be set from the first media frame
        // before that frame is converted, or the first chunk of every call reports an
        // offset of one Unix epoch.
        if (streamStartMs === 0) {
          const peeked = mediaFrameSchema.safeParse(safeJsonParse(message));
          if (peeked.success) streamStartMs = peeked.data.media.timestamp;
        }

        const event = parsePlivoFrame(message, negotiated, streamStartMs);
        if (event !== ignoredFrame) yield event;
      }

      // Plivo sends no `stop` frame, so the socket closing is the end of the call. The
      // engine's teardown keys off `stop`, so it is synthesised here rather than leaving
      // the stream to just end.
      yield { type: "stop", reason: "stream_closed" };
    },
  };

  return {
    events,
    writeAudio: (chunk) => sendNow(playAudioFrame(chunk)),
    /** Discards Plivo's queued audio. Acknowledged with a `clearedAudio` frame. */
    clear: () => sendAddressed((id) => JSON.stringify({ event: "clearAudio", streamId: id })),
    /**
     * Queues a named marker, which Plivo returns as `playedStream` once playback reaches
     * it. Plivo's name for the same mechanism as Twilio's `mark`.
     */
    mark: (name) =>
      sendAddressed((id) => JSON.stringify({ event: "checkpoint", streamId: id, name })),
    /**
     * Ends the call by closing the socket.
     *
     * Works for the same reason as Twilio's: `keepCallAlive="true"` ties the call's life
     * to the stream, so closing the socket ends the call. There is no hangup frame.
     */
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

// --------------------------------------------------------------------- numbers

/*
  https://www.plivo.com/docs/numbers/api/account-phone-number
  https://docs.plivo.com/docs/account/api/application

  Plivo routes a number through an Application: the number carries an `app_id`, and the
  application's `answer_url` is where its incoming calls go. So a number's inbound URL is
  read through its application, and pointing a number reuses or creates one.

  Clearing is unsupported. The docs describe assigning an `app_id` to a number and say
  nothing about unassigning one, so VoxAI does not guess at it.
*/

/**
 * A Plivo number as E.164. Plivo writes numbers without the `+` (its Number API does, see
 * `listNumbers`); a value that is not all digits, such as a SIP URI, is returned as it
 * came, and a number that already has its `+` is unchanged.
 */
export function plivoNumberToE164(carrierNumber: string): string {
  return /^\d{7,15}$/.test(carrierNumber) ? `+${carrierNumber}` : carrierNumber;
}

/** Plivo's maximum page size on both list endpoints. */
const plivoPageSize = 20;

const pageMetaSchema = z.object({ next: z.string().nullish() });

const numbersPageSchema = z.object({
  meta: pageMetaSchema.optional(),
  objects: z.array(
    z.object({
      number: z.string().min(1),
      alias: z.string().nullish(),
      /** A URI such as `/v1/Account/MA.../Application/12345/`, or null. */
      application: z.string().nullish(),
      voice_enabled: z.boolean().optional(),
      sms_enabled: z.boolean().optional(),
    }),
  ),
});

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

type PlivoApplication = z.output<typeof applicationsPageSchema>["objects"][number];

const createdApplicationSchema = z.object({
  app_id: z.union([z.string(), z.number()]).transform(String),
});

/**
 * Walks a Plivo list endpoint by offset until `meta.next` is null.
 *
 * The offset is advanced here rather than following `meta.next`, so every URL this sends
 * is one this file built.
 */
async function fetchAllPages<Item>(
  fetchPage: (offset: number) => Promise<
    Result<{
      readonly meta?: { readonly next?: string | null | undefined } | undefined;
      readonly objects: readonly Item[];
    }>
  >,
): Promise<Result<Item[]>> {
  const items: Item[] = [];
  for (let offset = 0; items.length < maxListedNumbers; offset += plivoPageSize) {
    // eslint-disable-next-line no-await-in-loop -- the next page exists only if this one says so
    const page = await fetchPage(offset);
    if (!page.ok) return page;
    items.push(...page.value.objects);
    const next = page.value.meta?.next;
    if (next === undefined || next === null) break;
  }
  return ok(items.slice(0, maxListedNumbers));
}

function listApplications(
  auth: PlivoAuth,
  signal: AbortSignal | undefined,
): Promise<Result<PlivoApplication[]>> {
  return fetchAllPages((offset) =>
    fetchParsed(
      applicationsPageSchema,
      providerRequest(
        {
          url: accountPath(auth, `Application/?limit=${plivoPageSize}&offset=${offset}`),
          headers: jsonHeaders(auth),
          providerId,
        },
        signal,
      ),
      "the account's applications",
    ),
  );
}

function applicationIdFromUri(uri: string | null | undefined): string | null {
  if (uri === undefined || uri === null) return null;
  return /\/Application\/([^/]+)\/?$/.exec(uri)?.[1] ?? null;
}

async function listNumbers(params: {
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<readonly CarrierNumber[]>> {
  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const numbers = await fetchAllPages((offset) =>
    fetchParsed(
      numbersPageSchema,
      providerRequest(
        {
          url: accountPath(auth.value, `Number/?limit=${plivoPageSize}&offset=${offset}`),
          headers: jsonHeaders(auth.value),
          providerId,
        },
        params.signal,
      ),
      "the account's phone numbers",
    ),
  );
  if (!numbers.ok) return numbers;

  const answerUrls = new Map<string, string | null>();
  if (numbers.value.some((entry) => applicationIdFromUri(entry.application) !== null)) {
    const applications = await listApplications(auth.value, params.signal);
    if (!applications.ok) return applications;
    for (const application of applications.value) {
      answerUrls.set(application.app_id, application.answer_url ?? null);
    }
  }

  return ok(
    numbers.value.map((entry) => {
      const bare = entry.number.replace(/^\+/, "");
      const applicationId = applicationIdFromUri(entry.application);
      const answerUrl = applicationId === null ? null : (answerUrls.get(applicationId) ?? null);
      return {
        phoneNumber: `+${bare}`,
        // Plivo's number endpoints are keyed by the number itself, without its `+`.
        providerNumberId: bare,
        label:
          entry.alias === undefined || entry.alias === null || entry.alias === ""
            ? null
            : entry.alias,
        capabilities: { voice: entry.voice_enabled ?? true, sms: entry.sms_enabled ?? false },
        inboundUrl: answerUrl === null || answerUrl === "" ? null : answerUrl,
        onTrunk: false,
      };
    }),
  );
}

/**
 * The engine's status URL beside its incoming URL.
 *
 * The status callback rides on the application as its `hangup_url`, and `setInboundUrl`
 * only receives the incoming URL. Both come from `telephonyWebhookUrl`, which differs only
 * in the last segment, so swapping it recovers the status URL. A URL without that segment
 * is not one the engine built, and its application gets no hangup URL.
 */
function statusUrlBeside(incomingUrl: string): string | null {
  const suffix = "/incoming";
  return incomingUrl.endsWith(suffix) ? `${incomingUrl.slice(0, -suffix.length)}/status` : null;
}

/** `voxai-engine`, or the first `voxai-engine-N` the account does not already use. */
function freeApplicationName(taken: ReadonlySet<string>): string {
  const base = "voxai-engine";
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

async function applicationFor(
  auth: PlivoAuth,
  url: string,
  signal: AbortSignal | undefined,
): Promise<Result<string>> {
  const applications = await listApplications(auth, signal);
  if (!applications.ok) return applications;

  const existing = applications.value.find((application) => application.answer_url === url);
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
    answer_url: url,
    answer_method: "POST",
  };
  const statusUrl = statusUrlBeside(url);
  if (statusUrl !== null) {
    body.hangup_url = statusUrl;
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
        "Plivo has no documented way to unlink a number from its application. Change it in the Plivo console.",
      ),
    );
  }

  const auth = readAuth(params.credentials);
  if (!auth.ok) return auth;

  const bare = params.providerNumberId.replace(/^\+/, "");
  if (bare === "") {
    return err(
      appError("invalid_input", "A Plivo number is required to route it.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const applicationId = await applicationFor(auth.value, params.url, params.signal);
  if (!applicationId.ok) return applicationId;

  const response = await providerFetch(
    providerRequest(
      {
        url: accountPath(auth.value, `Number/${encodeURIComponent(bare)}/`),
        method: "POST",
        headers: jsonHeaders(auth.value),
        body: JSON.stringify({ app_id: applicationId.value }),
        providerId,
      },
      params.signal,
    ),
  );
  return response.ok ? ok(undefined) : err(response.error);
}

// ----------------------------------------------------------------- the adapter

export const plivoAdapter: TelephonyAdapter = {
  providerId,
  audio: plivoAudio,
  placeCall,
  endCall,
  transferCall,
  startRecording,
  parseWebhook,
  routeWebhook,
  callStatus,
  toE164: plivoNumberToE164,
  authorizeRecording,
  answerIncoming: async (params) =>
    ok({
      kind: "respond",
      contentType: "text/xml; charset=utf-8",
      body: streamXml(params.streamUrl, params.customParameters),
    }),
  attachMediaSocket,
  listNumbers,
  setInboundUrl,
};
