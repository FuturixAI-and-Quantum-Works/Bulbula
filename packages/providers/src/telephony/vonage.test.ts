import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, verify } from "node:crypto";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import {
  frameAudio,
  ignoredFrame,
  parseVonageMessage,
  vonageAdapter,
  vonageConnectNcco,
  vonageNumberToE164,
  vonagePrivateKey,
} from "./vonage";

/**
 * Tests for the Vonage adapter: the exact Voice API requests and the RS256 JWT on them, the
 * HS256 signed webhooks, and the websocket's text messages and 20ms framing.
 */

const keyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKeyPem = keyPair.privateKey.export({ format: "pem", type: "pkcs8" }).toString();

const credentials = {
  applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  privateKey: privateKeyPem,
  signatureSecret: "vonage-signature-secret-not-a-secret",
};

const streamUrl = "wss://engine.voxai.test/media/9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0?token=abc";

type Captured = { url: string; init: RequestInit | undefined };

/** Records every outbound request and answers with what `respond` builds. */
function captureFetch(t: TestContext, respond: () => Response): Captured[] {
  const captured: Captured[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    captured.push({ url: String(input), init });
    return respond();
  });
  return captured;
}

const headersSchema = z.object({ Authorization: z.string(), "Content-Type": z.string() });
const claimsSchema = z.object({
  application_id: z.string(),
  iat: z.number(),
  exp: z.number(),
  jti: z.string().min(1),
});

/** Checks a request's bearer JWT against the public half of the key, returning its claims. */
function verifiedClaims(init: RequestInit | undefined) {
  const headers = headersSchema.parse(init?.headers);
  assert.equal(headers["Content-Type"], "application/json");
  const [header, claims, signature] = headers.Authorization.replace(/^Bearer /, "").split(".");
  assert.ok(header !== undefined && claims !== undefined && signature !== undefined);
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), {
    alg: "RS256",
    typ: "JWT",
  });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      keyPair.publicKey,
      Buffer.from(signature, "base64url"),
    ),
    "the JWT is signed by the application's private key",
  );
  return claimsSchema.parse(JSON.parse(Buffer.from(claims, "base64url").toString()));
}

test("Vonage placeCall: sends the exact create-call request with an inline NCCO", async (t) => {
  const captured = captureFetch(t, () =>
    Response.json(
      {
        uuid: "63f61863-4a51-4f6b-86e1-46edebcf9356",
        status: "started",
        direction: "outbound",
        conversation_uuid: "CON-f972836a-550f-45fa-956c-12a2ab5b7d22",
      },
      { status: 201 },
    ),
  );

  const placed = await vonageAdapter.placeCall({
    to: "+447700900000",
    from: "+447700900001",
    credentials,
    streamUrl,
    statusCallbackUrl: "https://engine.voxai.test/webhook/vonage/status",
    maxDurationSec: 600,
    ringTimeoutSec: 300,
    record: false,
  });

  assert.ok(placed.ok);
  assert.equal(placed.value.providerCallId, "63f61863-4a51-4f6b-86e1-46edebcf9356");

  const request = captured[0];
  assert.ok(request !== undefined);
  assert.equal(request.url, "https://api.nexmo.com/v1/calls");
  assert.equal(request.init?.method, "POST");
  assert.deepEqual(JSON.parse(z.string().parse(request.init?.body)), {
    to: [{ type: "phone", number: "447700900000" }],
    from: { type: "phone", number: "447700900001" },
    ncco: [
      {
        action: "connect",
        endpoint: [
          {
            type: "websocket",
            uri: streamUrl,
            "content-type": "audio/l16;rate=16000",
            headers: {},
          },
        ],
      },
    ],
    event_url: ["https://engine.voxai.test/webhook/vonage/status"],
    event_method: "POST",
    length_timer: 600,
    // Capped at Vonage's maximum.
    ringing_timer: 120,
  });

  const claims = verifiedClaims(request.init);
  assert.equal(claims.application_id, credentials.applicationId);
  assert.ok(claims.exp > claims.iat);
});

test("Vonage endCall: PUTs a hangup, and a 404 means already ended", async (t) => {
  const captured = captureFetch(t, () => Response.json({ title: "Not Found" }, { status: 404 }));
  const ended = await vonageAdapter.endCall({ providerCallId: "uuid-1", credentials });
  assert.ok(ended.ok);
  assert.equal(captured[0]?.url, "https://api.nexmo.com/v1/calls/uuid-1");
  assert.equal(captured[0]?.init?.method, "PUT");
  assert.deepEqual(JSON.parse(z.string().parse(captured[0]?.init?.body)), { action: "hangup" });
  verifiedClaims(captured[0]?.init);
});

test("Vonage transferCall: replaces the NCCO with a phone connect", async (t) => {
  // Vonage answers a successful modify with 204 and no body.
  const captured = captureFetch(t, () => new Response(null, { status: 204 }));
  const transferred = await vonageAdapter.transferCall({
    providerCallId: "uuid-1",
    to: "+14155550123",
    mode: "cold",
    engineOrigin: "https://engine.voxai.test",
    credentials,
  });
  assert.ok(transferred.ok);
  assert.deepEqual(JSON.parse(z.string().parse(captured[0]?.init?.body)), {
    action: "transfer",
    destination: {
      type: "ncco",
      ncco: [{ action: "connect", endpoint: [{ type: "phone", number: "14155550123" }] }],
    },
  });
});

test("Vonage private key: a key whose line breaks were lost or escaped still parses", () => {
  const body = privateKeyPem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s+/g, "");
  const flattened = `-----BEGIN PRIVATE KEY----- ${body} -----END PRIVATE KEY-----`;
  const escaped = privateKeyPem.replace(/\n/g, "\\n");
  assert.ok(vonagePrivateKey(flattened).ok, "spaces instead of line breaks");
  assert.ok(vonagePrivateKey(escaped).ok, "literal \\n sequences");
  const bare = vonagePrivateKey(body);
  assert.ok(!bare.ok);
  assert.equal(bare.error.code, "invalid_input");
});

// ------------------------------------------------------------------- webhooks

/** Signs a webhook the way Vonage does: an HS256 JWT whose `payload_hash` covers the body. */
function signedHeaders(
  body: string,
  overrides: { secret?: string; iat?: number; alg?: string; payloadHash?: string } = {},
) {
  const header = Buffer.from(
    JSON.stringify({ alg: overrides.alg ?? "HS256", typ: "JWT" }),
  ).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({
      iat: overrides.iat ?? Math.floor(Date.now() / 1000),
      jti: "c5ba8f24-1a14-4c10-bfdf-3fbe8ce511b5",
      iss: "Vonage",
      payload_hash: overrides.payloadHash ?? createHash("sha256").update(body).digest("hex"),
      api_key: "a1b2c3d4",
      application_id: credentials.applicationId,
    }),
  ).toString("base64url");
  const signature = createHmac("sha256", overrides.secret ?? credentials.signatureSecret)
    .update(`${header}.${claims}`)
    .digest("base64url");
  return {
    authorization: `Bearer ${header}.${claims}.${signature}`,
    "content-type": "application/json",
  };
}

const completedEvent = JSON.stringify({
  start_time: "2026-10-13T10:00:00.000Z",
  rate: "0.01",
  from: "447700900001",
  to: "447700900000",
  uuid: "63f61863-4a51-4f6b-86e1-46edebcf9356",
  conversation_uuid: "CON-f972836a-550f-45fa-956c-12a2ab5b7d22",
  status: "completed",
  direction: "outbound",
  duration: "42",
  timestamp: "2026-10-13T10:00:42.000Z",
});

const statusUrl = "https://engine.voxai.test/webhook/vonage/status";

test("Vonage webhook: a signed completed event normalises to a status", () => {
  const result = vonageAdapter.parseWebhook({
    rawBody: completedEvent,
    headers: signedHeaders(completedEvent),
    credentials,
    url: statusUrl,
  });
  assert.ok(result.ok, result.ok ? "" : result.error.message);
  assert.deepEqual(result.value, {
    type: "status",
    providerCallId: "63f61863-4a51-4f6b-86e1-46edebcf9356",
    providerStatus: "completed",
    durationSec: 42,
  });
});

test("Vonage webhook: a signed answer request is an incoming call in E.164", () => {
  const answer = JSON.stringify({
    to: "447700900000",
    from: "447700900001",
    uuid: "aaaaaaaa-0000-4000-8000-000000000001",
    conversation_uuid: "CON-aaaaaaaa",
    region_url: "https://api-eu-3.vonage.com",
  });
  const result = vonageAdapter.parseWebhook({
    rawBody: answer,
    headers: signedHeaders(answer),
    credentials,
    url: "https://engine.voxai.test/webhook/vonage/incoming",
  });
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    type: "incoming_call",
    providerCallId: "aaaaaaaa-0000-4000-8000-000000000001",
    from: "+447700900001",
    to: "+447700900000",
  });
});

test("Vonage webhook: tampering, a wrong secret, alg none, staleness and no token are all forbidden", () => {
  const cases = [
    {
      body: completedEvent.replace("completed", "answered"),
      headers: signedHeaders(completedEvent),
    },
    { body: completedEvent, headers: signedHeaders(completedEvent, { secret: "guess" }) },
    { body: completedEvent, headers: signedHeaders(completedEvent, { alg: "none" }) },
    {
      body: completedEvent,
      headers: signedHeaders(completedEvent, { iat: Math.floor(Date.now() / 1000) - 3600 }),
    },
    { body: completedEvent, headers: { "content-type": "application/json" } },
  ];
  for (const { body, headers } of cases) {
    const result = vonageAdapter.parseWebhook({
      rawBody: body,
      headers,
      credentials,
      url: statusUrl,
    });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "forbidden");
  }
});

test("Vonage webhook: a token signed for another application is forbidden", () => {
  const result = vonageAdapter.parseWebhook({
    rawBody: completedEvent,
    headers: signedHeaders(completedEvent),
    credentials: { ...credentials, applicationId: "another-application" },
    url: statusUrl,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Vonage answerIncoming: returns the connect NCCO carrying the call uuid", async () => {
  const answer = await vonageAdapter.answerIncoming({
    providerCallId: "uuid-in",
    streamUrl,
    customParameters: { callId: "9e8d7c6b" },
    credentials,
  });
  assert.ok(answer.ok && answer.value.kind === "respond");
  assert.equal(answer.value.contentType, "application/json");
  assert.deepEqual(
    JSON.parse(answer.value.body),
    vonageConnectNcco(streamUrl, { callId: "9e8d7c6b", uuid: "uuid-in" }),
  );
});

// ------------------------------------------------------------------- websocket

test("Vonage messages: connected, dtmf, notify and unknown events", () => {
  assert.deepEqual(
    parseVonageMessage(
      JSON.stringify({
        event: "websocket:connected",
        "content-type": "audio/l16;rate=16000",
        uuid: "uuid-in",
        callId: "9e8d7c6b",
      }),
    ),
    {
      type: "start",
      providerCallId: "uuid-in",
      streamId: "uuid-in",
      audio: { encoding: "linear16", sampleRate: 16000 },
      customParameters: { uuid: "uuid-in", callId: "9e8d7c6b" },
    },
  );
  assert.deepEqual(
    parseVonageMessage(JSON.stringify({ event: "websocket:dtmf", digit: "5", duration: 260 })),
    {
      type: "dtmf",
      digit: "5",
      timestampMs: 0,
    },
  );
  assert.deepEqual(
    parseVonageMessage(JSON.stringify({ event: "websocket:notify", payload: { name: "turn-3" } })),
    { type: "mark_reached", name: "turn-3" },
  );
  assert.equal(parseVonageMessage(JSON.stringify({ event: "websocket:cleared" })), ignoredFrame);
  const broken = parseVonageMessage("not json");
  assert.ok(broken !== ignoredFrame && broken.type === "error");
});

test("Vonage framing: whole 640-byte frames, padded with silence on flush", () => {
  const split = frameAudio(new Uint8Array(1500).fill(9), 640, false);
  assert.deepEqual(
    split.frames.map((frame) => frame.byteLength),
    [640, 640],
  );
  assert.equal(split.rest.byteLength, 220);

  const flushed = frameAudio(split.rest, 640, true);
  assert.deepEqual(
    flushed.frames.map((frame) => frame.byteLength),
    [640],
  );
  assert.equal(flushed.frames[0]?.[219], 9);
  assert.equal(flushed.frames[0]?.[220], 0);
});

test("Vonage numbers: bare digits gain a +, anything else is left alone", () => {
  assert.equal(vonageNumberToE164("447700900000"), "+447700900000");
  assert.equal(vonageNumberToE164("+447700900000"), "+447700900000");
  assert.equal(vonageNumberToE164("Unknown"), "Unknown");
});

// ---- routing and status

test("Vonage routing: a completed event routes by the call the verified event names", () => {
  const headers = signedHeaders(completedEvent);
  const parsed = vonageAdapter.parseWebhook({
    rawBody: completedEvent,
    headers,
    credentials,
    url: statusUrl,
  });
  assert.ok(parsed.ok);
  assert.deepEqual(
    vonageAdapter.routeWebhook({ rawBody: completedEvent, headers, endpoint: "status" }),
    { kind: "call", providerCallId: parsed.value.providerCallId },
  );
});

test("Vonage routing: an answer request routes by the number the verified event names", () => {
  const answer = JSON.stringify({
    to: "447700900000",
    from: "447700900001",
    uuid: "aaaaaaaa-0000-4000-8000-000000000001",
    conversation_uuid: "CON-aaaaaaaa",
  });
  const headers = signedHeaders(answer);
  const parsed = vonageAdapter.parseWebhook({
    rawBody: answer,
    headers,
    credentials,
    url: "https://engine.voxai.test/webhook/vonage/incoming",
  });
  assert.ok(parsed.ok && parsed.value.type === "incoming_call");
  assert.deepEqual(vonageAdapter.routeWebhook({ rawBody: answer, headers, endpoint: "incoming" }), {
    kind: "number",
    dialled: parsed.value.to,
  });
});

test("Vonage routing: a machine-detection event with only call_uuid routes by it", () => {
  assert.deepEqual(
    vonageAdapter.routeWebhook({
      rawBody: JSON.stringify({
        call_uuid: "aaaaaaaa-0000-4000-8000-000000000002",
        status: "human",
      }),
      headers: { "content-type": "application/json" },
      endpoint: "status",
    }),
    { kind: "call", providerCallId: "aaaaaaaa-0000-4000-8000-000000000002" },
  );
});

test("Vonage routing: JSON sent as text/plain still routes by its JSON to", () => {
  assert.deepEqual(
    vonageAdapter.routeWebhook({
      rawBody: JSON.stringify({ to: "447700900000", from: "447700900001", uuid: "u-1" }),
      headers: { "content-type": "text/plain" },
      endpoint: "incoming",
    }),
    { kind: "number", dialled: "+447700900000" },
  );
});

test("Vonage routing: an empty id, a form body or no key routes nowhere", () => {
  const headers = { "content-type": "application/json" };
  assert.equal(
    vonageAdapter.routeWebhook({
      rawBody: JSON.stringify({ uuid: "", status: "completed" }),
      headers,
      endpoint: "status",
    }),
    null,
  );
  assert.equal(
    vonageAdapter.routeWebhook({ rawBody: "to=447700900000", headers: {}, endpoint: "incoming" }),
    null,
  );
  assert.equal(
    vonageAdapter.routeWebhook({
      rawBody: JSON.stringify({ from: "447700900001" }),
      headers,
      endpoint: "incoming",
    }),
    null,
  );
});

test("Vonage callStatus: every status in its table maps", () => {
  const expected = {
    started: "initiated",
    ringing: "ringing",
    answered: "in_progress",
    completed: "completed",
    busy: "busy",
    cancelled: "canceled",
    unanswered: "no_answer",
    timeout: "no_answer",
    rejected: "rejected",
    failed: "failed",
  } as const;
  for (const [status, callStatus] of Object.entries(expected)) {
    assert.equal(vonageAdapter.callStatus(status), callStatus, status);
  }
});

test("Vonage callStatus: spelling variants map the same, and an unknown word maps to null", () => {
  assert.equal(vonageAdapter.callStatus("Un-Answered"), null);
  assert.equal(vonageAdapter.callStatus("Unanswered"), "no_answer");
  assert.equal(vonageAdapter.callStatus("ANSWERED"), "in_progress");
  assert.equal(vonageAdapter.callStatus("machine"), null);
});
