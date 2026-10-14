import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import {
  chunkAudio,
  exotelAdapter,
  exotelApiHost,
  exotelNumberToE164,
  exotelStreamUrl,
  ignoredFrame,
  parseExotelFrame,
} from "./exotel";
import { encodeBase64Audio } from "./wire";

/**
 * Tests for the Exotel adapter: the exact `Calls/connect` request, the shared-secret check
 * that stands in for a signature, the applet's stream URL, and the chunking Exotel needs.
 */

const credentials = {
  accountSid: "voxaitest1",
  apiKey: "exotel-api-key-not-a-secret",
  apiToken: "exotel-api-token-not-a-secret",
  subdomain: "api.in.exotel.com",
  webhookSecret: "exotel-webhook-secret-not-a-secret",
};

const streamUrl =
  "wss://engine.voxai.test/media/9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0?token=abc.DEF_123-x";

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

test("Exotel placeCall: sends the exact Calls/connect form", async (t) => {
  const captured = captureFetch(t, () =>
    Response.json({ Call: { Sid: "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c", Status: "in-progress" } }),
  );

  const placed = await exotelAdapter.placeCall({
    to: "+919876543210",
    from: "+918030752400",
    credentials,
    streamUrl,
    statusCallbackUrl: "https://engine.voxai.test/webhook/exotel/status",
    maxDurationSec: 600,
    ringTimeoutSec: 30,
    record: false,
  });

  assert.ok(placed.ok);
  assert.equal(placed.value.providerCallId, "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c");

  const request = captured[0];
  assert.ok(request !== undefined);
  assert.equal(request.url, "https://api.in.exotel.com/v1/Accounts/voxaitest1/Calls/connect.json");
  assert.equal(request.init?.method, "POST");
  assert.deepEqual(request.init?.headers, {
    Authorization: `Basic ${Buffer.from(`${credentials.apiKey}:${credentials.apiToken}`).toString("base64")}`,
    "Content-Type": "application/x-www-form-urlencoded",
  });
  assert.deepEqual(
    [...new URLSearchParams(z.string().parse(request.init?.body))],
    [
      ["From", "+919876543210"],
      ["CallerId", "+918030752400"],
      [
        "StreamUrl",
        "wss://engine.voxai.test/media/9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0/abc.DEF_123-x",
      ],
      ["StreamType", "bidirectional"],
      [
        "StatusCallback",
        "https://engine.voxai.test/webhook/exotel/status?secret=exotel-webhook-secret-not-a-secret",
      ],
      ["StatusCallbackContentType", "application/json"],
      ["StatusCallbackEvents[0]", "terminal"],
      ["StatusCallbackEvents[1]", "answered"],
      ["TimeLimit", "600"],
      ["TimeOut", "30"],
      ["Record", "false"],
    ],
  );
});

test("Exotel placeCall: refuses to send credentials to a host that is not Exotel's", async (t) => {
  const captured = captureFetch(t, () => Response.json({}));
  const placed = await exotelAdapter.placeCall({
    to: "+919876543210",
    from: "+918030752400",
    credentials: { ...credentials, subdomain: "attacker.example.com" },
    streamUrl,
    statusCallbackUrl: "https://engine.voxai.test/webhook/exotel/status",
    maxDurationSec: 600,
    record: false,
  });
  assert.ok(!placed.ok);
  assert.equal(placed.error.code, "invalid_input");
  assert.equal(captured.length, 0);
});

test("Exotel API host: accepts the forms Exotel shows", () => {
  for (const form of [
    "api.in.exotel.com",
    "@api.in.exotel.com",
    "https://api.in.exotel.com/",
    " API.IN.EXOTEL.COM ",
  ]) {
    const host = exotelApiHost(form);
    assert.ok(host.ok, form);
    assert.equal(host.value, "api.in.exotel.com");
  }
});

const statusUrl = `https://engine.voxai.test/webhook/exotel/status?secret=${credentials.webhookSecret}`;

/** A terminal status callback, fields as documented at /voice-v1/api-reference/status-callback. */
const terminalCallback = JSON.stringify({
  CallSid: "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c",
  EventType: "terminal",
  Status: "completed",
  DateUpdated: "2026-10-13 10:04:05",
  ConversationDuration: 42,
  Direction: "outbound-api",
  RecordingUrl: null,
});

test("Exotel webhook: a terminal callback with the secret normalises to a status", () => {
  const result = exotelAdapter.parseWebhook({
    rawBody: terminalCallback,
    headers: { "content-type": "application/json" },
    credentials,
    url: statusUrl,
  });
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    type: "status",
    providerCallId: "b6cfaf1c2e3d4f5a6b7c8d9e0f1a2b3c",
    providerStatus: "completed",
    durationSec: 42,
  });
});

test("Exotel webhook: the answered event reports answered", () => {
  const result = exotelAdapter.parseWebhook({
    rawBody: JSON.stringify({ CallSid: "sid-1", EventType: "answered", Status: "in-progress" }),
    headers: { "content-type": "application/json" },
    credentials,
    url: statusUrl,
  });
  assert.ok(result.ok && result.value.type === "status");
  assert.equal(result.value.providerStatus, "answered");
});

test("Exotel webhook: a wrong or missing secret is forbidden", () => {
  for (const url of [
    "https://engine.voxai.test/webhook/exotel/status",
    "https://engine.voxai.test/webhook/exotel/status?secret=guess",
  ]) {
    const result = exotelAdapter.parseWebhook({
      rawBody: terminalCallback,
      headers: { "content-type": "application/json" },
      credentials,
      url,
    });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "forbidden");
  }
});

test("Exotel webhook: without a stored secret nothing verifies", () => {
  const { webhookSecret: _omitted, ...withoutSecret } = credentials;
  const result = exotelAdapter.parseWebhook({
    rawBody: terminalCallback,
    headers: { "content-type": "application/json" },
    credentials: withoutSecret,
    url: statusUrl,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
});

test("Exotel webhook: a stored secret shorter than 32 characters verifies nothing", () => {
  const short = "short-secret";
  const result = exotelAdapter.parseWebhook({
    rawBody: terminalCallback,
    headers: { "content-type": "application/json" },
    credentials: { ...credentials, webhookSecret: short },
    url: `https://engine.voxai.test/webhook/exotel/status?secret=${short}`,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
});

test("Exotel applet lookup: a query string is an incoming call in E.164", () => {
  const query =
    "CallSid=sid-in&CallFrom=09876543210&CallTo=08030752400&From=09876543210&To=08030752400&Direction=incoming";
  const result = exotelAdapter.parseWebhook({
    rawBody: `secret=${credentials.webhookSecret}&${query}`,
    headers: {},
    credentials,
    url: `https://engine.voxai.test/webhook/exotel/incoming?secret=${credentials.webhookSecret}&${query}`,
  });
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    type: "incoming_call",
    providerCallId: "sid-in",
    from: "+919876543210",
    to: "+918030752400",
  });
});

test("Exotel answerIncoming: returns the stream URL as JSON with the token in the path", async () => {
  const answer = await exotelAdapter.answerIncoming({
    providerCallId: "sid-in",
    streamUrl,
    customParameters: { callId: "9e8d7c6b" },
    credentials,
  });
  assert.ok(answer.ok && answer.value.kind === "respond");
  assert.equal(answer.value.contentType, "application/json");
  assert.deepEqual(JSON.parse(answer.value.body), {
    url: "wss://engine.voxai.test/media/9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0/abc.DEF_123-x?callId=9e8d7c6b",
  });
});

test("Exotel stream URL: oversize custom parameters are dropped, not truncated", () => {
  const url = exotelStreamUrl(streamUrl, { note: "x".repeat(300) });
  assert.equal(
    url,
    "wss://engine.voxai.test/media/9e8d7c6b-5a49-4382-a716-f5e4d3c2b1a0/abc.DEF_123-x",
  );
});

test("Exotel numbers: national, 91-prefixed and E.164 forms all become E.164", () => {
  assert.equal(exotelNumberToE164("08030752400"), "+918030752400");
  assert.equal(exotelNumberToE164("918030752400"), "+918030752400");
  assert.equal(exotelNumberToE164("9876543210"), "+919876543210");
  assert.equal(exotelNumberToE164("+14155550123"), "+14155550123");
  assert.equal(exotelNumberToE164("anonymous"), "anonymous");
});

test("Exotel frames: start, media, dtmf, mark and stop", () => {
  const start = parseExotelFrame(
    JSON.stringify({
      event: "start",
      sequence_number: 1,
      stream_sid: "stream-1",
      start: {
        stream_sid: "stream-1",
        call_sid: "sid-in",
        account_sid: "voxaitest1",
        from: "09876543210",
        to: "08030752400",
        custom_parameters: { callId: "9e8d7c6b" },
        media_format: { encoding: "base64", sample_rate: "8000", bit_rate: "128kbps" },
      },
    }),
  );
  assert.deepEqual(start, {
    type: "start",
    providerCallId: "sid-in",
    streamId: "stream-1",
    audio: { encoding: "linear16", sampleRate: 8000 },
    from: "+919876543210",
    to: "+918030752400",
    customParameters: { callId: "9e8d7c6b" },
  });

  const samples = new Uint8Array([1, 2, 3, 4]);
  const media = parseExotelFrame(
    JSON.stringify({
      event: "media",
      stream_sid: "stream-1",
      media: { chunk: 2, timestamp: "40", payload: encodeBase64Audio(samples) },
    }),
  );
  assert.ok(media !== ignoredFrame && media.type === "audio");
  assert.deepEqual([...media.chunk.data], [1, 2, 3, 4]);
  assert.equal(media.chunk.timestampMs, 40);

  assert.deepEqual(
    parseExotelFrame(JSON.stringify({ event: "dtmf", dtmf: { digit: 5, duration: 120 } })),
    {
      type: "dtmf",
      digit: "5",
      timestampMs: 0,
    },
  );
  assert.deepEqual(parseExotelFrame(JSON.stringify({ event: "mark", mark: { name: "turn-3" } })), {
    type: "mark_reached",
    name: "turn-3",
  });
  assert.deepEqual(
    parseExotelFrame(
      JSON.stringify({ event: "stop", stop: { call_sid: "sid-in", reason: "callended" } }),
    ),
    { type: "stop", reason: "callended" },
  );
  assert.equal(parseExotelFrame(JSON.stringify({ event: "connected" })), ignoredFrame);
});

test("Exotel chunking: whole 320-byte multiples of at least 3.2KB, padded on flush", () => {
  const held = chunkAudio(new Uint8Array(3000), false);
  assert.equal(held.chunks.length, 0, "under the minimum is held back");
  assert.equal(held.rest.byteLength, 3000);

  const split = chunkAudio(new Uint8Array(5000), false);
  assert.deepEqual(
    split.chunks.map((chunk) => chunk.byteLength),
    [4800],
  );
  assert.equal(split.rest.byteLength, 200);

  const flushed = chunkAudio(new Uint8Array(200).fill(7), true);
  assert.deepEqual(
    flushed.chunks.map((chunk) => chunk.byteLength),
    [3200],
  );
  assert.equal(flushed.chunks[0]?.[199], 7);
  assert.equal(flushed.chunks[0]?.[200], 0, "padded with silence");
  assert.equal(flushed.rest.byteLength, 0);
});

// ---- routing and status

test("Exotel routing: a terminal callback routes by the call the verified event names", () => {
  const headers = { "content-type": "application/json" };
  const parsed = exotelAdapter.parseWebhook({
    rawBody: terminalCallback,
    headers,
    credentials,
    url: statusUrl,
  });
  assert.ok(parsed.ok);
  assert.deepEqual(
    exotelAdapter.routeWebhook({ rawBody: terminalCallback, headers, endpoint: "status" }),
    { kind: "call", providerCallId: parsed.value.providerCallId },
  );
});

test("Exotel routing: an applet lookup routes by the number the verified event names", () => {
  const query =
    "CallSid=sid-in&CallFrom=09876543210&CallTo=08030752400&From=09876543210&To=08030752400&Direction=incoming";
  const rawBody = `secret=${credentials.webhookSecret}&${query}`;
  const parsed = exotelAdapter.parseWebhook({
    rawBody,
    headers: {},
    credentials,
    url: `https://engine.voxai.test/webhook/exotel/incoming?${rawBody}`,
  });
  assert.ok(parsed.ok && parsed.value.type === "incoming_call");
  assert.deepEqual(exotelAdapter.routeWebhook({ rawBody, headers: {}, endpoint: "incoming" }), {
    kind: "number",
    dialled: parsed.value.to,
  });
});

test("Exotel routing: CallTo stands in for a missing To, in E.164", () => {
  assert.deepEqual(
    exotelAdapter.routeWebhook({
      rawBody: "CallSid=sid-in&CallFrom=09876543210&CallTo=08030752400",
      headers: {},
      endpoint: "incoming",
    }),
    { kind: "number", dialled: "+918030752400" },
  );
});

test("Exotel routing: a lowercase to, an empty CallSid or no key routes nowhere", () => {
  assert.equal(
    exotelAdapter.routeWebhook({
      rawBody: JSON.stringify({ CallSid: "sid-in", to: "08030752400" }),
      headers: { "content-type": "application/json" },
      endpoint: "incoming",
    }),
    null,
  );
  assert.equal(
    exotelAdapter.routeWebhook({
      rawBody: "CallSid=&Status=completed",
      headers: {},
      endpoint: "status",
    }),
    null,
  );
  assert.equal(
    exotelAdapter.routeWebhook({ rawBody: "Status=completed", headers: {}, endpoint: "status" }),
    null,
  );
});

test("Exotel callStatus: every status in its table maps", () => {
  const expected = {
    answered: "in_progress",
    in_progress: "in_progress",
    ringing: "ringing",
    completed: "completed",
    busy: "busy",
    no_answer: "no_answer",
    failed: "failed",
    canceled: "canceled",
  } as const;
  for (const [status, callStatus] of Object.entries(expected)) {
    assert.equal(exotelAdapter.callStatus(status), callStatus, status);
  }
});

test("Exotel callStatus: spelling variants map the same, and an unknown word maps to null", () => {
  assert.equal(exotelAdapter.callStatus("No-Answer"), "no_answer");
  assert.equal(exotelAdapter.callStatus("in progress"), "in_progress");
  assert.equal(exotelAdapter.callStatus("machine"), null);
});
