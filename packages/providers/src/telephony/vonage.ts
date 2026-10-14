import {
  createHash,
  createHmac,
  createPrivateKey,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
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
  fetchParsed,
  firstPresentField,
  isCredentialedRecordingHost,
  providerRequest,
  readHeader,
  safeJsonParse,
  signaturesMatch,
  unverifiedFieldsSchema,
  type Draft,
} from "./wire";

/**
 * Vonage: the Voice API with NCCO, application-signed JWTs, and a WebSocket that carries
 * audio as binary frames.
 *
 * Checked against Vonage's docs on 2026-10-13:
 * https://developer.vonage.com/en/api/voice
 * https://developer.vonage.com/en/voice/voice-api/guides/websockets
 * https://developer.vonage.com/en/getting-started/concepts/webhooks
 *
 * Four things here work unlike the other carriers:
 *
 * **Two secrets, for two directions.** Requests to Vonage carry a JWT we sign with the
 * application's RSA private key (`vonageJwt`). Webhooks from Vonage carry a JWT Vonage signs
 * with the account's signature secret, HMAC-SHA256, whose `payload_hash` claim binds it to
 * the body (`parseWebhook`). Neither can stand in for the other.
 *
 * **Audio is binary, not base64 JSON.** After one `websocket:connected` text message, every
 * frame is raw 16-bit little-endian PCM, 20ms per frame. We send the same back, cut to
 * exactly 20ms (see `frameAudio`). Text messages remain for control: `clear`, `notify`
 * (our mark), and DTMF.
 *
 * **Numbers have no `+`.** Vonage writes `447700900000` where everything else here is E.164.
 * See `vonageNumberToE164`.
 *
 * **Inbound and outbound share one NCCO.** An inbound call is answered by returning it from
 * the answer webhook; an outbound call carries it inline on the dial, so Vonage never has to
 * fetch anything from us to start talking.
 */

const providerId = "vonage";

const apiBase = "https://api.nexmo.com";

/** linear16 at 16kHz, per the registry: the rate Vonage recommends for websockets. */
const vonageAudio: AudioProfile = audioProfileFor(providerId);

/** The websocket endpoint's audio format, which fixes the rate of both directions. */
const websocketContentType = `audio/l16;rate=${vonageAudio.sampleRate}`;

// ------------------------------------------------------------------ credentials

/** The two JWT segments' encoding. */
function base64UrlJson(value: Readonly<Record<string, string | number>>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/**
 * Parses a pasted private key, repairing what a form does to it.
 *
 * Vonage hands out a PEM file. By the time it reaches us it may have lost its line breaks
 * (pasted into a single-line input), had them turned into spaces, or carry literal `\n`
 * sequences (copied from an `.env` file). Each of those makes Node reject the key, so the
 * base64 body is pulled out and re-wrapped at 64 columns before parsing. A value with no
 * PEM armour at all is refused with a message saying what to paste.
 */
export function vonagePrivateKey(pasted: string): Result<KeyObject> {
  const unescaped = pasted.replace(/\\n/g, "\n").trim();
  const armour = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(unescaped);
  const label = armour?.[1];
  const body = armour?.[2]?.replace(/\s+/g, "");
  if (label === undefined || body === undefined || body === "") {
    return err(
      appError(
        "invalid_input",
        "The Vonage private key should be the whole private.key file, including its BEGIN PRIVATE KEY and END PRIVATE KEY lines.",
        { details: { provider: providerId, field: "privateKey" }, retryable: false },
      ),
    );
  }

  const wrapped = body.match(/.{1,64}/g)?.join("\n") ?? body;
  try {
    return ok(createPrivateKey(`-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----\n`));
  } catch (cause) {
    return err(
      appError("invalid_input", "The Vonage private key could not be read as an RSA key.", {
        details: { provider: providerId, field: "privateKey" },
        retryable: false,
        cause,
      }),
    );
  }
}

type VonageAuth = {
  readonly applicationId: string;
  readonly privateKey: KeyObject;
};

function readAuth(credentials: Credentials): Result<VonageAuth> {
  const applicationId = requireCredential(credentials, providerId, "applicationId");
  if (!applicationId.ok) return applicationId;
  const pem = requireCredential(credentials, providerId, "privateKey");
  if (!pem.ok) return pem;
  const privateKey = vonagePrivateKey(pem.value);
  if (!privateKey.ok) return privateKey;
  return ok({ applicationId: applicationId.value, privateKey: privateKey.value });
}

/** How long a request JWT is valid. Each request mints its own, so this only needs to cover one. */
const requestJwtLifetimeSec = 300;

/**
 * A Voice API bearer token: RS256 over `application_id`, `iat`, `exp` and a fresh `jti`.
 *
 * Exported for the credential probe and the tests.
 */
export function vonageJwt(
  auth: VonageAuth,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const claims = base64UrlJson({
    application_id: auth.applicationId,
    iat: nowSec,
    exp: nowSec + requestJwtLifetimeSec,
    jti: randomUUID(),
  });
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`, "utf8"), auth.privateKey);
  return `${header}.${claims}.${signature.toString("base64url")}`;
}

/** An `Authorization` header value carrying a freshly minted JWT. */
export function vonageAuthorization(credentials: Credentials): Result<string> {
  const auth = readAuth(credentials);
  if (!auth.ok) return auth;
  return ok(`Bearer ${vonageJwt(auth.value)}`);
}

/**
 * Vonage serves recordings from its own API hosts, and those take the same freshly minted
 * application JWT as every other Voice API request.
 */
function authorizeRecording(params: {
  readonly recordingUrl: string;
  readonly credentials: Credentials;
}): Result<RecordingAuthorization> {
  const credentialed = isCredentialedRecordingHost(
    params.recordingUrl,
    providerId,
    (hostname) => hostname.endsWith(".nexmo.com") || hostname.endsWith(".vonage.com"),
  );
  if (!credentialed.ok) return credentialed;
  if (!credentialed.value) return ok({ kind: "anonymous" });
  const authorization = vonageAuthorization(params.credentials);
  if (!authorization.ok) return authorization;
  return ok({ kind: "header", authorization: authorization.value });
}

/** The headers for a JWT-authenticated JSON request. */
function vonageJsonHeaders(credentials: Credentials): Result<Readonly<Record<string, string>>> {
  const authorization = vonageAuthorization(credentials);
  if (!authorization.ok) return authorization;
  return ok({ Authorization: authorization.value, "Content-Type": "application/json" });
}

/**
 * Vonage's credential probe: one page of the application's calls, authenticated with a JWT
 * signed by the private key. That proves the key parses, belongs to the application, and
 * is accepted. The signature secret is required too, though only an incoming webhook can
 * test it.
 */
export const vonageCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const signatureSecret = requireCredential(credentials, providerId, "signatureSecret");
  if (!signatureSecret.ok) return signatureSecret;
  const authorization = vonageAuthorization(credentials);
  if (!authorization.ok) return authorization;

  return probeRequest({
    url: `${apiBase}/v1/calls?page_size=1`,
    headers: { Authorization: authorization.value },
    providerId,
    signal,
  });
};

// ------------------------------------------------------------------- numbers

/**
 * A Vonage number as E.164. Vonage sends bare digits; a value that is not all digits, such
 * as a SIP URI or `Unknown` for a withheld caller, is returned as it came.
 */
export function vonageNumberToE164(carrierNumber: string): string {
  return /^\d{7,15}$/.test(carrierNumber) ? `+${carrierNumber}` : carrierNumber;
}

/** An E.164 number as Vonage writes it, without the `+`. */
function vonageNumber(e164: string): string {
  return e164.replace(/^\+/, "");
}

// ------------------------------------------------------------------------ ncco

/**
 * The NCCO that connects a call to our websocket.
 *
 * `headers` are not HTTP headers: Vonage delivers them in the `websocket:connected` message,
 * which is how the call's uuid and our own parameters reach the media session.
 *
 * Exported so the tests assert the exact document.
 */
export function vonageConnectNcco(streamUrl: string, headers: Readonly<Record<string, string>>) {
  return [
    {
      action: "connect",
      endpoint: [
        {
          type: "websocket",
          uri: streamUrl,
          "content-type": websocketContentType,
          headers: { ...headers },
        },
      ],
    },
  ];
}

// -------------------------------------------------------------------- dialling

const createCallResponseSchema = z.object({
  uuid: z.string().min(1),
  status: z.string().optional(),
  direction: z.string().optional(),
  conversation_uuid: z.string().optional(),
});

/**
 * Places an outbound call with the NCCO inline.
 *
 * `length_timer` is Vonage's own ceiling on the call, the backstop the contract asks for,
 * and `ringing_timer` is capped at Vonage's maximum of 120 seconds. Recording is not
 * requested here: Vonage records through a `record` NCCO action rather than a flag, and the
 * engine does not ask for recordings yet.
 */
async function placeCall(params: PlaceCallParams): Promise<Result<PlacedCall>> {
  const headers = vonageJsonHeaders(params.credentials);
  if (!headers.ok) return headers;

  const body: Draft<{
    to: readonly { type: string; number: string }[];
    from: { type: string; number: string };
    ncco: ReturnType<typeof vonageConnectNcco>;
    event_url: readonly string[];
    event_method: string;
    length_timer: number;
    ringing_timer?: number;
  }> = {
    to: [{ type: "phone", number: vonageNumber(params.to) }],
    from: { type: "phone", number: vonageNumber(params.from) },
    ncco: vonageConnectNcco(params.streamUrl, {}),
    event_url: [params.statusCallbackUrl],
    event_method: "POST",
    length_timer: params.maxDurationSec,
  };
  if (params.ringTimeoutSec !== undefined) {
    body.ringing_timer = Math.min(120, Math.max(1, params.ringTimeoutSec));
  }

  const created = await fetchParsed(
    createCallResponseSchema,
    providerRequest(
      {
        url: `${apiBase}/v1/calls`,
        method: "POST",
        headers: headers.value,
        body: JSON.stringify(body),
        providerId,
      },
      params.signal,
    ),
    "the placed call",
  );
  if (!created.ok) return created;

  return ok({ providerCallId: created.value.uuid });
}

/** The body of a transfer: a new NCCO that dials the destination. */
function transferBody(to: string) {
  return {
    action: "transfer",
    destination: {
      type: "ncco",
      ncco: [{ action: "connect", endpoint: [{ type: "phone", number: vonageNumber(to) }] }],
    },
  } as const;
}

/** What `PUT /v1/calls/{uuid}` is asked to do. */
type CallModification = { readonly action: "hangup" } | ReturnType<typeof transferBody>;

/** Modifies a live call: hangup or transfer. */
async function modifyCall(
  credentials: Credentials,
  uuid: string,
  body: CallModification,
  signal?: AbortSignal,
): Promise<Result<void>> {
  if (uuid === "") {
    return err(
      appError("invalid_input", "A Vonage call uuid is required.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }
  const headers = vonageJsonHeaders(credentials);
  if (!headers.ok) return headers;

  const response = await providerFetch(
    providerRequest(
      {
        url: `${apiBase}/v1/calls/${encodeURIComponent(uuid)}`,
        method: "PUT",
        headers: headers.value,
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
  const result = await modifyCall(
    params.credentials,
    params.providerCallId,
    { action: "hangup" },
    params.signal,
  );
  // A call Vonage no longer knows about has already ended, which is what was asked for.
  if (!result.ok && result.error.details?.status === 404) return ok(undefined);
  return result;
}

/**
 * Transfers a live call by replacing its NCCO with one that dials the destination.
 *
 * Both modes are the same request: Vonage has no announced-transfer primitive, so a warm
 * transfer is the agent saying so before calling this.
 */
async function transferCall(params: {
  readonly providerCallId: string;
  readonly to: string;
  readonly mode: "warm" | "cold";
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<void>> {
  return modifyCall(
    params.credentials,
    params.providerCallId,
    transferBody(params.to),
    params.signal,
  );
}

/**
 * Answers an inbound call by returning the NCCO from the answer webhook.
 *
 * The call's uuid goes into the websocket headers so the media session's `start` event can
 * name the call: Vonage's `websocket:connected` message carries nothing else that would.
 */
function answerIncoming(params: {
  readonly providerCallId: string;
  readonly streamUrl: string;
  readonly customParameters?: Readonly<Record<string, string>>;
}): Promise<Result<IncomingCallAnswer>> {
  return Promise.resolve(
    ok({
      kind: "respond",
      contentType: "application/json",
      body: JSON.stringify(
        vonageConnectNcco(params.streamUrl, {
          ...params.customParameters,
          uuid: params.providerCallId,
        }),
      ),
    }),
  );
}

// -------------------------------------------------------------------- webhooks

/** How far a webhook JWT's `iat` may be from now, in seconds. Matches the Telnyx window. */
const replayWindowSec = 300;

const webhookJwtHeaderSchema = z.object({ alg: z.literal("HS256") });

const webhookClaimsSchema = z.object({
  iat: z.number(),
  payload_hash: z.string().min(1),
  application_id: z.string().optional(),
  iss: z.string().optional(),
});

function forbidden(message: string): Result<TelephonyWebhook> {
  return err(
    appError("forbidden", message, { details: { provider: providerId }, retryable: false }),
  );
}

/**
 * Verifies a Vonage webhook's signed JWT, returning its claims.
 *
 * Four checks, all required:
 *
 * 1. The header names HS256 and nothing else. Accepting the token's own choice of algorithm
 *    is the classic JWT downgrade, `none` included.
 * 2. The HMAC-SHA256 over `header.claims` matches, keyed with the signature secret and
 *    compared in constant time.
 * 3. `iat` is within five minutes, since a signed token otherwise replays forever.
 * 4. `payload_hash` is the SHA-256 of the exact body. Vonage calls this optional over TLS,
 *    but without it a captured token could be replayed with any body inside the window.
 */
function verifyWebhookJwt(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signatureSecret: string;
}): Result<z.infer<typeof webhookClaimsSchema>> {
  const authorization = readHeader(params.headers, "authorization");
  const token = authorization?.replace(/^Bearer\s+/i, "");
  const [header, claims, signature, extra] = token?.split(".") ?? [];
  if (
    header === undefined ||
    claims === undefined ||
    signature === undefined ||
    extra !== undefined
  ) {
    return err(
      appError("forbidden", "This request is missing its Vonage signed JWT.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const parsedHeader = webhookJwtHeaderSchema.safeParse(
    safeJsonParse(Buffer.from(header, "base64url").toString("utf8")),
  );
  const expected = createHmac("sha256", params.signatureSecret)
    .update(`${header}.${claims}`, "utf8")
    .digest("base64url");
  if (!parsedHeader.success || !signaturesMatch(expected, signature)) {
    return err(
      appError("forbidden", "The Vonage signature does not match this request.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const parsedClaims = webhookClaimsSchema.safeParse(
    safeJsonParse(Buffer.from(claims, "base64url").toString("utf8")),
  );
  if (!parsedClaims.success) {
    return err(
      appError("forbidden", "This Vonage JWT is missing its iat or payload_hash claim.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const ageSec = Math.abs(Date.now() / 1000 - parsedClaims.data.iat);
  if (ageSec > replayWindowSec) {
    return err(
      appError(
        "forbidden",
        `This Vonage webhook is ${Math.round(ageSec)} seconds old, outside the ${replayWindowSec}-second replay window.`,
        { details: { provider: providerId, ageSec: Math.round(ageSec) }, retryable: false },
      ),
    );
  }

  const bodyHash = createHash("sha256").update(params.rawBody, "utf8").digest("hex");
  if (!signaturesMatch(bodyHash, parsedClaims.data.payload_hash.toLowerCase())) {
    return err(
      appError(
        "forbidden",
        "This Vonage webhook's body does not match its signed payload hash. If this is the answer webhook, set its HTTP method to POST in the Vonage application.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }

  return ok(parsedClaims.data);
}

/**
 * Vonage's answer and event payloads, as far as we read them.
 *
 * The answer webhook has `to`, `from` and `uuid` and no `status`; every event has a
 * `status`. The machine-detection event names the call `call_uuid` instead of `uuid`.
 */
const webhookBodySchema = z.object({
  uuid: z.string().min(1).optional(),
  call_uuid: z.string().min(1).optional(),
  conversation_uuid: z.string().optional(),
  status: z.string().min(1).optional(),
  direction: z.string().optional(),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  duration: z.coerce.number().int().min(0).optional(),
  recording_url: z.string().min(1).optional(),
});

/**
 * Verifies a Vonage webhook and normalises it.
 *
 * Both the answer webhook and event webhooks must use POST, Vonage's default for events and
 * a setting for the answer URL: the signed hash covers the body, and a GET has none.
 */
function parseWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly credentials: Credentials;
  readonly url: string;
}): Result<TelephonyWebhook> {
  const signatureSecret = requireCredential(params.credentials, providerId, "signatureSecret");
  if (!signatureSecret.ok) {
    return err(
      appError(
        "credential_missing",
        "Vonage webhooks cannot be verified without the signature secret. Copy it from API Settings in the Vonage dashboard into Connections → Vonage.",
        { details: { provider: providerId, field: "signatureSecret" }, retryable: false },
      ),
    );
  }

  const claims = verifyWebhookJwt({
    rawBody: params.rawBody,
    headers: params.headers,
    signatureSecret: signatureSecret.value,
  });
  if (!claims.ok) return claims;

  // A token signed for another of the account's applications is not one of ours. The claim
  // is optional in Vonage's schema, so only a mismatch is refused.
  const applicationId = params.credentials["applicationId"];
  if (
    claims.value.application_id !== undefined &&
    applicationId !== undefined &&
    applicationId !== "" &&
    claims.value.application_id !== applicationId
  ) {
    return forbidden("This Vonage webhook was signed for a different application.");
  }

  const parsed = webhookBodySchema.safeParse(safeJsonParse(params.rawBody));
  if (!parsed.success) {
    return err(
      appError("invalid_input", "This Vonage webhook is not the JSON body VoxAI expects.", {
        details: { provider: providerId },
        retryable: false,
        cause: parsed.error,
      }),
    );
  }
  const body = parsed.data;
  const callId = body.uuid ?? body.call_uuid;
  if (callId === undefined) {
    return err(
      appError("invalid_input", "This Vonage webhook carries no call uuid.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  if (body.status !== undefined) {
    const webhook: Draft<Extract<TelephonyWebhook, { type: "status" }>> = {
      type: "status",
      providerCallId: callId,
      providerStatus: body.status,
    };
    if (body.duration !== undefined) webhook.durationSec = body.duration;
    if (body.recording_url !== undefined) webhook.recordingUrl = body.recording_url;
    return ok(webhook);
  }

  if (body.from === undefined || body.to === undefined) {
    return err(
      appError(
        "invalid_input",
        "This Vonage webhook carries neither a status nor a caller and dialled number.",
        { details: { provider: providerId }, retryable: false },
      ),
    );
  }
  return ok({
    type: "incoming_call",
    providerCallId: callId,
    from: vonageNumberToE164(body.from),
    to: vonageNumberToE164(body.to),
  });
}

// ------------------------------------------------------------ routing and status

/**
 * The routing key of an unverified webhook, read as JSON whatever the content type, as
 * `parseWebhook` reads it: an incoming call's `to` in E.164, a status change's `uuid`, or
 * the machine-detection event's `call_uuid`.
 */
function routeWebhook(params: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly endpoint: TelephonyWebhookKind;
}): WebhookRouting | null {
  const parsed = unverifiedFieldsSchema.safeParse(safeJsonParse(params.rawBody));
  if (!parsed.success) return null;
  const fields = parsed.data;

  if (params.endpoint === "incoming") {
    const dialled = firstPresentField(fields, ["to"]);
    return dialled === undefined ? null : { kind: "number", dialled: vonageNumberToE164(dialled) };
  }
  const providerCallId = firstPresentField(fields, ["uuid", "call_uuid"]);
  return providerCallId === undefined ? null : { kind: "call", providerCallId };
}

/**
 * Vonage's documented call statuses, keyed in normalised form. `started` is its first event
 * for a call it has created; `unanswered` is a call that rang out.
 */
const vonageCallStatuses: ReadonlyMap<string, CallStatus> = new Map<string, CallStatus>([
  ["started", "initiated"],
  ["ringing", "ringing"],
  ["answered", "in_progress"],
  ["completed", "completed"],
  ["busy", "busy"],
  ["cancelled", "canceled"],
  ["unanswered", "no_answer"],
  ["timeout", "no_answer"],
  ["rejected", "rejected"],
  ["failed", "failed"],
]);

function callStatus(providerStatus: string): CallStatus | null {
  return callStatusFrom(vonageCallStatuses, providerStatus);
}

// ---------------------------------------------------------------- media frames

/** The rate out of a websocket content type such as `audio/l16;rate=16000`. */
function sampleRateOf(contentType: string | undefined): AudioProfile["sampleRate"] {
  const rate = Number(/rate=(\d+)/.exec(contentType ?? "")?.[1]);
  return rate === 8000 || rate === 16000 || rate === 24000 ? rate : vonageAudio.sampleRate;
}

const connectedMessageSchema = z
  .object({ event: z.literal("websocket:connected"), "content-type": z.string().optional() })
  .catchall(z.unknown());

const dtmfMessageSchema = z.object({
  event: z.literal("websocket:dtmf"),
  digit: z.coerce.string().optional(),
  dtmf: z.object({ digits: z.coerce.string().optional() }).optional(),
});

const notifyMessageSchema = z.object({
  event: z.literal("websocket:notify"),
  payload: z.object({ name: z.string() }).catchall(z.unknown()),
});

const eventMessageSchema = z.object({ event: z.string().min(1) });

export const ignoredFrame = Symbol("vonage.ignoredFrame");

/**
 * Parses one Vonage text message. Pure and exported for the tests.
 *
 * Audio never comes through here: it arrives as binary frames. Event names Vonage adds
 * later, such as `websocket:cleared` acknowledging a clear, are ignored rather than reported
 * as errors, since none of them changes how the call is handled.
 */
export function parseVonageMessage(text: string): MediaEvent | typeof ignoredFrame {
  const json = safeJsonParse(text);
  const kind = eventMessageSchema.safeParse(json);
  if (!kind.success) {
    return {
      type: "error",
      error: appError("provider_error", "Vonage sent a text message in an unrecognised shape.", {
        details: { provider: providerId },
        retryable: false,
        cause: kind.error,
      }),
    };
  }

  switch (kind.data.event) {
    case "websocket:connected": {
      const connected = connectedMessageSchema.safeParse(json);
      if (!connected.success) return ignoredFrame;
      const custom: Record<string, string> = {};
      for (const [key, value] of Object.entries(connected.data)) {
        if (key === "event" || key === "content-type") continue;
        const header = z.string().safeParse(value);
        if (header.success) custom[key] = header.data;
      }
      const event: Draft<Extract<MediaEvent, { type: "start" }>> = {
        type: "start",
        // Empty on an outbound call, whose uuid did not exist when the NCCO was built. The
        // engine already holds it from `placeCall`.
        providerCallId: custom["uuid"] ?? "",
        // One socket is one stream, and Vonage names neither.
        streamId: custom["uuid"] ?? "vonage-websocket",
        audio: { encoding: "linear16", sampleRate: sampleRateOf(connected.data["content-type"]) },
      };
      if (Object.keys(custom).length > 0) event.customParameters = custom;
      return event;
    }

    case "websocket:dtmf": {
      const dtmf = dtmfMessageSchema.safeParse(json);
      const digit = dtmf.success ? (dtmf.data.digit ?? dtmf.data.dtmf?.digits) : undefined;
      if (digit === undefined || digit === "") return ignoredFrame;
      return { type: "dtmf", digit, timestampMs: 0 };
    }

    case "websocket:notify": {
      const notify = notifyMessageSchema.safeParse(json);
      return notify.success
        ? { type: "mark_reached", name: notify.data.payload.name }
        : ignoredFrame;
    }

    default:
      return ignoredFrame;
  }
}

// --------------------------------------------------------------- media session

/**
 * Splits audio into whole 20ms frames, returning the frames and the leftover bytes.
 *
 * Vonage plays websocket audio as 20ms packets and documents the frame as such, so sending
 * whatever size the synthesiser produced risks clipped or dropped audio. With `flush`, a
 * partial frame is padded with silence and sent, which a mark needs so that nothing is left
 * behind it.
 *
 * Exported for the tests.
 */
export function frameAudio(pending: Uint8Array, frameBytes: number, flush: boolean) {
  const frames: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  while (pending.byteLength - offset >= frameBytes) {
    const frame = new Uint8Array(frameBytes);
    frame.set(pending.subarray(offset, offset + frameBytes));
    frames.push(frame);
    offset += frameBytes;
  }
  const rest = pending.slice(offset);
  if (!flush || rest.byteLength === 0) return { frames, rest };

  const padded = new Uint8Array(frameBytes);
  padded.set(rest);
  frames.push(padded);
  return { frames, rest: new Uint8Array(0) };
}

/** The text commands we send on the websocket. */
type ControlMessage =
  | { readonly action: "clear" }
  | { readonly action: "notify"; readonly payload: { readonly name: string } };

/** Bytes in 20ms of 16-bit mono audio at a rate. */
function frameBytesFor(sampleRate: number): number {
  return (sampleRate / 50) * 2;
}

function attachMediaSocket(params: {
  readonly socket: WebSocket;
  readonly signal: AbortSignal;
}): MediaSession {
  const { socket, signal } = params;

  let negotiated: AudioProfile = vonageAudio;
  /** Synthesised audio not yet sent, short of a whole frame. */
  let pending: Uint8Array = new Uint8Array(0);
  /** Bytes of caller audio received, for each chunk's offset into the stream. */
  let receivedBytes = 0;

  const sendFrames = (frames: readonly Uint8Array<ArrayBuffer>[]) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    for (const frame of frames) socket.send(frame);
  };

  const sendText = (message: ControlMessage): Promise<void> => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    return Promise.resolve();
  };

  const drain = (flush: boolean) => {
    const split = frameAudio(pending, frameBytesFor(negotiated.sampleRate), flush);
    pending = split.rest;
    return split.frames;
  };

  const events: AsyncIterable<MediaEvent> = {
    async *[Symbol.asyncIterator]() {
      for await (const message of socketMessages(socket, signal)) {
        if (message instanceof ArrayBuffer) {
          const timestampMs = (receivedBytes / (negotiated.sampleRate * 2)) * 1000;
          receivedBytes += message.byteLength;
          yield {
            type: "audio",
            chunk: {
              data: new Uint8Array(message),
              encoding: "linear16",
              sampleRate: negotiated.sampleRate,
              timestampMs: Math.round(timestampMs),
            },
          };
          continue;
        }

        const event = parseVonageMessage(message);
        if (event === ignoredFrame) continue;
        if (event.type === "start") negotiated = event.audio;
        yield event;
      }
    },
  };

  return {
    events,
    writeAudio: (chunk: AudioChunk) => {
      const joined = new Uint8Array(pending.byteLength + chunk.data.byteLength);
      joined.set(pending);
      joined.set(chunk.data, pending.byteLength);
      pending = joined;
      sendFrames(drain(false));
      return Promise.resolve();
    },
    /** Drops held audio and Vonage's queue. Vonage acknowledges with `websocket:cleared`. */
    clear: () => {
      pending = new Uint8Array(0);
      return sendText({ action: "clear" });
    },
    /**
     * Vonage's `notify`: echoed back as `websocket:notify` with the same payload once the
     * audio queued before it has played.
     */
    mark: (name) => {
      sendFrames(drain(true));
      return sendText({ action: "notify", payload: { name } });
    },
    /**
     * Closes the socket. The NCCO's only action is the websocket connect, so once that leg
     * leaves there is nothing left for the call to do and Vonage ends it.
     */
    hangup: async () => {
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, "hangup");
    },
    close: async () => {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    },
  };
}

// ----------------------------------------------------------------- the adapter

/**
 * No `listNumbers` or `setInboundUrl`: Vonage's Numbers API authenticates with the account
 * API key and secret, and the stored credential holds only an application id and private key.
 */
export const vonageAdapter: TelephonyAdapter = {
  providerId,
  audio: vonageAudio,
  placeCall,
  toE164: vonageNumberToE164,
  endCall,
  transferCall,
  parseWebhook,
  routeWebhook,
  callStatus,
  authorizeRecording,
  answerIncoming,
  attachMediaSocket,
};
