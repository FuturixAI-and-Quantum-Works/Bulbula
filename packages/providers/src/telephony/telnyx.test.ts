import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { ignoredFrame, parseTelnyxFrame, telnyxAdapter } from "./telnyx";
import { scriptFetch } from "../testing/fake-fetch";
import { encodeBase64Audio } from "./wire";
import type { MediaEvent } from "./types";

/**
 * Tests for Telnyx's Ed25519 webhook verification and frame parsing.
 *
 * Unlike Twilio and Plivo, this signature scheme is asymmetric, so the test holds a private
 * key the adapter never sees and signs with it — which is a stronger check than an
 * independently reimplemented HMAC: the adapter cannot produce a signature at all, only
 * verify one, so there is no possibility of the test mirroring the implementation.
 */

/** A throwaway key pair. Telnyx publishes the public half as raw base64. */
const keyPair = generateKeyPairSync("ed25519");

/** The 32 raw public key bytes, base64 — the format the Telnyx portal shows. */
const publicKeyBase64 = keyPair.publicKey
  .export({ format: "der", type: "spki" })
  // An Ed25519 SPKI DER is a fixed 12-byte prefix followed by the 32-byte key.
  .subarray(12)
  .toString("base64");

const credentials = {
  apiKey: "KEY_test_not_a_real_key",
  connectionId: "1234567890",
  publicKey: publicKeyBase64,
};

/** Signs a body the way Telnyx does: `timestamp + "|" + rawBody`. */
function telnyxSignature(timestamp: string, rawBody: string): string {
  return sign(null, Buffer.from(`${timestamp}|${rawBody}`, "utf8"), keyPair.privateKey).toString(
    "base64",
  );
}

/** A timestamp inside the replay window. */
function nowSeconds(): string {
  return String(Math.floor(Date.now() / 1000));
}

const hangupBody = JSON.stringify({
  data: {
    event_type: "call.hangup",
    payload: {
      call_control_id: "v2:T02llQxIyaRkhfRKxgAP8nY511EhFLizdvdUKJiSw8d6A9BborherQ",
      call_leg_id: "2dc6fc34-f9e0-11ea-b68e-02420a0f7768",
      hangup_cause: "normal_clearing",
      from: "+14155551234",
      to: "+14155555678",
    },
  },
});

const webhookUrl = "https://voxai.example.com/telephony/telnyx/status";

test("Telnyx webhook: a genuine signature verifies and normalises", () => {
  const timestamp = nowSeconds();
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, hangupBody),
      "telnyx-timestamp": timestamp,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(
    result.ok,
    `expected verification to succeed, got ${result.ok ? "" : result.error.code}`,
  );
  assert.ok(result.value.type === "status");
  assert.equal(result.value.providerStatus, "completed");
  assert.equal(
    result.value.providerCallId,
    "v2:T02llQxIyaRkhfRKxgAP8nY511EhFLizdvdUKJiSw8d6A9BborherQ",
  );
});

test("Telnyx webhook: a tampered body is rejected", () => {
  const timestamp = nowSeconds();
  const signature = telnyxSignature(timestamp, hangupBody);
  const tampered = hangupBody.replace("call.hangup", "call.answered");

  const result = telnyxAdapter.parseWebhook({
    rawBody: tampered,
    headers: { "telnyx-signature-ed25519": signature, "telnyx-timestamp": timestamp },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Telnyx webhook: a signature from the wrong key is rejected", () => {
  // The realistic attack: anyone can generate a key pair and sign a payload. Only the
  // account's own public key must verify.
  const attacker = generateKeyPairSync("ed25519");
  const timestamp = nowSeconds();
  const forged = sign(
    null,
    Buffer.from(`${timestamp}|${hangupBody}`, "utf8"),
    attacker.privateKey,
  ).toString("base64");

  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: { "telnyx-signature-ed25519": forged, "telnyx-timestamp": timestamp },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Telnyx webhook: a tampered timestamp is rejected", () => {
  // The timestamp is inside the signed payload, so changing it to evade the replay window
  // also breaks the signature.
  const timestamp = nowSeconds();
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, hangupBody),
      "telnyx-timestamp": String(Number(timestamp) + 1),
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Telnyx webhook: a correctly signed but stale request is rejected", () => {
  // Ed25519 signatures never expire, so without a replay window a captured webhook stays
  // valid forever. This is the only thing stopping a replayed "call answered" from
  // corrupting a call record later.
  const stale = String(Math.floor(Date.now() / 1000) - 3600);
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(stale, hangupBody),
      "telnyx-timestamp": stale,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
  assert.match(result.error.message, /replay window/);
});

test("Telnyx webhook: a malformed signature is rejected rather than throwing", () => {
  // `crypto.verify` throws on garbage, and an attacker controls this value — so an
  // exception here would turn a bad signature into a 500 and a crash loop into a denial of
  // service on the webhook endpoint.
  const timestamp = nowSeconds();
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: { "telnyx-signature-ed25519": "not-base64-!!!", "telnyx-timestamp": timestamp },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Telnyx webhook: a missing public key is a credential problem, not a rejection", () => {
  // The key is not an API credential and cannot be derived from one, so the user has to go
  // and copy it from the portal. Reporting `forbidden` would send them hunting the wrong
  // fault.
  const timestamp = nowSeconds();
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, hangupBody),
      "telnyx-timestamp": timestamp,
    },
    credentials: { apiKey: credentials.apiKey, connectionId: credentials.connectionId },
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(result.error.details?.field, "publicKey");
});

test("Telnyx webhook: a public key of the wrong length is rejected, not guessed at", () => {
  const timestamp = nowSeconds();
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, hangupBody),
      "telnyx-timestamp": timestamp,
    },
    credentials: { ...credentials, publicKey: Buffer.from("too short").toString("base64") },
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Telnyx webhook: missing signature headers are rejected, never trusted", () => {
  const result = telnyxAdapter.parseWebhook({
    rawBody: hangupBody,
    headers: {},
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Telnyx webhook: a recording event carries its URL and duration in seconds", () => {
  const body = JSON.stringify({
    data: {
      event_type: "call.recording.saved",
      payload: {
        call_control_id: "v2:abc",
        recording_urls: { mp3: "https://recordings.telnyx.example/abc.mp3" },
        duration_millis: 42_500,
      },
    },
  });
  const timestamp = nowSeconds();

  const result = telnyxAdapter.parseWebhook({
    rawBody: body,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, body),
      "telnyx-timestamp": timestamp,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(result.ok);
  assert.ok(result.value.type === "recording_ready");
  assert.equal(result.value.recordingUrl, "https://recordings.telnyx.example/abc.mp3");
  // Telnyx reports milliseconds; the contract is seconds.
  assert.equal(result.value.durationSec, 43);
});

function parseInitiated(direction: "incoming" | "outgoing") {
  const body = JSON.stringify({
    data: {
      event_type: "call.initiated",
      payload: {
        call_control_id: "v3:initiated",
        from: "+14155551234",
        to: "+14155555678",
        direction,
        state: direction === "incoming" ? "parked" : "bridging",
      },
    },
  });
  const timestamp = nowSeconds();
  return telnyxAdapter.parseWebhook({
    rawBody: body,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, body),
      "telnyx-timestamp": timestamp,
    },
    credentials,
    url: webhookUrl,
  });
}

test("Telnyx webhook: an incoming call.initiated is a call to answer", () => {
  const result = parseInitiated("incoming");
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    type: "incoming_call",
    providerCallId: "v3:initiated",
    from: "+14155551234",
    to: "+14155555678",
  });
});

test("Telnyx webhook: an outgoing call.initiated is a status change, not a call to answer", () => {
  // Telnyx sends `call.initiated` for calls we dial too. Read as incoming, it reached the
  // status endpoint as an "incoming call" and was refused with a 400.
  const result = parseInitiated("outgoing");
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    type: "status",
    providerCallId: "v3:initiated",
    providerStatus: "call.initiated",
  });
});

/** Signs and parses any Telnyx event body. */
function parseSigned(data: { event_type: string; payload: Readonly<Record<string, string>> }) {
  const body = JSON.stringify({ data });
  const timestamp = nowSeconds();
  return telnyxAdapter.parseWebhook({
    rawBody: body,
    headers: {
      "telnyx-signature-ed25519": telnyxSignature(timestamp, body),
      "telnyx-timestamp": timestamp,
    },
    credentials,
    url: webhookUrl,
  });
}

test("Telnyx webhook: call.answered is reported as answered", () => {
  const result = parseSigned({
    event_type: "call.answered",
    payload: { call_control_id: "v3:answered" },
  });
  assert.ok(result.ok);
  assert.ok(result.value.type === "status");
  assert.equal(result.value.providerStatus, "answered");
});

test("Telnyx webhook: a hangup's cause is its outcome", () => {
  // The raw `call.hangup` matched nothing in the engine's table, so an unanswered call
  // stayed `initiated` forever. The cause is what says how the call ended.
  const cases = [
    ["normal_clearing", "completed"],
    ["user_busy", "busy"],
    ["timeout", "no_answer"],
    ["no_answer", "no_answer"],
    ["call_rejected", "rejected"],
    ["originator_cancel", "canceled"],
    ["USER_BUSY", "busy"],
  ] as const;
  for (const [cause, expected] of cases) {
    const result = parseSigned({
      event_type: "call.hangup",
      payload: { call_control_id: "v3:hangup", hangup_cause: cause },
    });
    assert.ok(result.ok, cause);
    assert.ok(result.value.type === "status", cause);
    assert.equal(result.value.providerStatus, expected, cause);
  }
});

test("Telnyx webhook: a hangup with no or an unknown cause is completed", () => {
  for (const payload of [
    { call_control_id: "v3:hangup" },
    { call_control_id: "v3:hangup", hangup_cause: "unspecified" },
  ]) {
    const result = parseSigned({ event_type: "call.hangup", payload });
    assert.ok(result.ok);
    assert.ok(result.value.type === "status");
    assert.equal(result.value.providerStatus, "completed");
  }
});

test("Telnyx webhook: other events pass through as their event type", () => {
  const result = parseSigned({
    event_type: "call.bridged",
    payload: { call_control_id: "v3:bridged" },
  });
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    type: "status",
    providerCallId: "v3:bridged",
    providerStatus: "call.bridged",
  });
});

// ---------------------------------------------------------------- media frames

function expectEvent(text: string): MediaEvent {
  const event = parseTelnyxFrame(text);
  if (event === ignoredFrame) {
    throw new Error("expected a media event, got an ignored frame");
  }
  return event;
}

test("frame: start uses snake_case and reports the call control id", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "start",
      sequence_number: "1",
      stream_id: "32DE0DEA-53CB-4B21-89A4-9E1819C043BC",
      start: {
        call_control_id: "v2:abc",
        call_session_id: "ff55a038-6f5d-11ef-9692-02420aeffb1f",
        from: "+13125550123",
        to: "+13125550199",
        media_format: { encoding: "L16", sample_rate: 8000, channels: 1 },
      },
    }),
  );

  assert.ok(event.type === "start");
  // `call_control_id`, not `call_leg_id`: it is the one commands take.
  assert.equal(event.providerCallId, "v2:abc");
  assert.equal(event.streamId, "32DE0DEA-53CB-4B21-89A4-9E1819C043BC");
  // `L16` is linear PCM; `PCMU` would be μ-law.
  assert.deepEqual(event.audio, { encoding: "linear16", sampleRate: 8000 });
  assert.equal(event.from, "+13125550123");
});

test("frame: PCMU is reported as μ-law rather than silently as linear16", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "start",
      stream_id: "s1",
      start: { call_control_id: "v2:abc", media_format: { encoding: "PCMU", sample_rate: 8000 } },
    }),
  );
  assert.ok(event.type === "start");
  assert.equal(event.audio.encoding, "mulaw");
});

test("frame: media decodes the payload", () => {
  const audio = new Uint8Array([0x10, 0x20, 0x30, 0x40]);
  const event = expectEvent(
    JSON.stringify({
      event: "media",
      sequence_number: "4",
      stream_id: "s1",
      media: { track: "inbound", chunk: "2", timestamp: "5", payload: encodeBase64Audio(audio) },
    }),
  );

  assert.ok(event.type === "audio");
  assert.deepEqual([...event.chunk.data], [...audio]);
  assert.equal(event.chunk.timestampMs, 5);
});

test("frame: mark becomes mark_reached", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "mark",
      stream_id: "s1",
      sequence_number: "5",
      mark: { name: "some_mark_name" },
    }),
  );
  assert.ok(event.type === "mark_reached");
  assert.equal(event.name, "some_mark_name");
});

test("frame: Telnyx's own error frame surfaces as an error event", () => {
  // `100005 rate_limit_reached` almost always means the stream is in mp3 mode rather than
  // rtp, which is precisely the misconfiguration this adapter sets out to prevent — so the
  // code is worth carrying through, and it is retryable.
  const event = expectEvent(
    JSON.stringify({
      event: "error",
      stream_id: "s1",
      payload: { code: 100005, title: "rate_limit_reached", detail: "too many payloads" },
    }),
  );
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
  assert.equal(event.error.details?.code, 100005);
  assert.equal(event.error.retryable, true);
});

test("frame: an invalid_media error is reported as not retryable", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "error",
      stream_id: "s1",
      payload: { code: 100004, title: "invalid_media" },
    }),
  );
  assert.ok(event.type === "error");
  assert.equal(event.error.retryable, false);
});

test("frame: the connected handshake is ignored", () => {
  const event = parseTelnyxFrame(JSON.stringify({ event: "connected", version: "1.0.0" }));
  assert.equal(event, ignoredFrame);
});

test("frame: malformed JSON yields an error event rather than throwing", () => {
  const event = expectEvent("<html>gateway error</html>");
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

test("frame: an unknown encoding yields an error rather than a guess", () => {
  // Guessing here is the inaudible-failure case, so an unrecognised codec must not be
  // coerced into one of ours.
  const event = expectEvent(
    JSON.stringify({
      event: "start",
      stream_id: "s1",
      start: { call_control_id: "v2:abc", media_format: { encoding: "OPUS", sample_rate: 16000 } },
    }),
  );
  assert.ok(event.type === "error");
});

type SentRequest = {
  readonly url: string;
  readonly method: string | undefined;
  readonly authorization: string | null;
  readonly body: unknown;
};

/** Replaces `fetch` for one test, recording each request and answering with `status`. */
function captureTelnyxRequests(t: TestContext, status: (url: string) => number): SentRequest[] {
  const sent: SentRequest[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    sent.push({
      url,
      method: init?.method,
      authorization: new Headers(init?.headers).get("authorization"),
      body: JSON.parse(z.string().parse(init?.body)),
    });
    return new Response(JSON.stringify({ data: { result: "ok" } }), {
      status: status(url),
      headers: { "content-type": "application/json" },
    });
  });
  return sent;
}

const inboundCallControlId = "v3:inbound-call-control-id";
const mediaUrl = "wss://engine.voxai.example.com/media/9e8d7c6b?token=abc";

test("inbound: an incoming call is answered, then streamed in rtp, by command", async (t) => {
  const sent = captureTelnyxRequests(t, () => 200);

  const answer = await telnyxAdapter.answerIncoming({
    providerCallId: inboundCallControlId,
    streamUrl: mediaUrl,
    customParameters: { callId: "9e8d7c6b" },
    credentials,
  });

  assert.deepEqual(answer, { ok: true, value: { kind: "acknowledge" } });
  assert.deepEqual(sent, [
    {
      url: "https://api.telnyx.com/v2/calls/v3%3Ainbound-call-control-id/actions/answer",
      method: "POST",
      authorization: "Bearer KEY_test_not_a_real_key",
      body: { command_id: "voxai-answer" },
    },
    {
      url: "https://api.telnyx.com/v2/calls/v3%3Ainbound-call-control-id/actions/streaming_start",
      method: "POST",
      authorization: "Bearer KEY_test_not_a_real_key",
      body: {
        stream_url: mediaUrl,
        // Only the caller's audio: `both_tracks` would feed the agent's own speech back to
        // the transcriber as though the caller had said it.
        stream_track: "inbound_track",
        // The mp3 default accepts one payload per second, which cannot carry conversational
        // audio and raises no error.
        stream_bidirectional_mode: "rtp",
        stream_bidirectional_codec: "L16",
        stream_bidirectional_sampling_rate: 8000,
        command_id: "voxai-stream",
      },
    },
  ]);
});

test("inbound: a refused answer stops before streaming and reports the error", async (t) => {
  const sent = captureTelnyxRequests(t, () => 422);

  const answer = await telnyxAdapter.answerIncoming({
    providerCallId: inboundCallControlId,
    streamUrl: mediaUrl,
    credentials,
  });

  assert.equal(answer.ok, false);
  assert.deepEqual(
    sent.map((request) => request.url.split("/").at(-1)),
    ["answer"],
    "no stream is started on a call that was not answered",
  );
});

test("inbound: a missing API key is reported without calling Telnyx", async (t) => {
  const sent = captureTelnyxRequests(t, () => 200);

  const answer = await telnyxAdapter.answerIncoming({
    providerCallId: inboundCallControlId,
    streamUrl: mediaUrl,
    credentials: { connectionId: "1234567890", publicKey: publicKeyBase64 },
  });

  assert.ok(!answer.ok && answer.error.code === "credential_missing");
  assert.deepEqual(sent, []);
});

test("registry: the adapter declares linear16 at 8kHz", () => {
  assert.deepEqual(telnyxAdapter.audio, { encoding: "linear16", sampleRate: 8000 });
  assert.equal(telnyxAdapter.providerId, "telnyx");
});

const telnyxBearer = "Bearer KEY_test_not_a_real_key";
const telnyxEngineIncoming = "https://engine.voxai.example.com/webhook/telnyx/incoming";

function phoneNumbersPage(pageNumber: number, data: readonly unknown[]) {
  return {
    data,
    meta: { page_number: pageNumber, page_size: 250, total_pages: 2, total_results: data.length },
  };
}

test("Telnyx listNumbers: pages to total_pages and reads each connection's webhook", async (t) => {
  const sent = scriptFetch(t, (request) => {
    if (request.url.includes("page%5Bnumber%5D=1")) {
      return {
        json: phoneNumbersPage(1, [
          {
            id: "111",
            phone_number: "+14155550100",
            connection_id: "1234567890",
            messaging_profile_id: "mp-1",
          },
        ]),
      };
    }
    if (request.url.includes("page%5Bnumber%5D=2")) {
      return {
        json: phoneNumbersPage(2, [
          { id: "222", phone_number: "+14155550102", connection_id: "sip-999" },
          { id: "333", phone_number: "+14155550103", connection_id: null },
        ]),
      };
    }
    if (request.url.endsWith("/call_control_applications/1234567890")) {
      return { json: { data: { id: "1234567890", webhook_event_url: telnyxEngineIncoming } } };
    }
    return { status: 404, json: { errors: [{ title: "Resource not found" }] } };
  });

  const listed = await telnyxAdapter.listNumbers?.({ credentials });

  assert.deepEqual(
    sent.map(({ method, url, authorization }) => ({ method, url, authorization })),
    [
      {
        method: "GET",
        url: "https://api.telnyx.com/v2/phone_numbers?page%5Bnumber%5D=1&page%5Bsize%5D=250",
        authorization: telnyxBearer,
      },
      {
        method: "GET",
        url: "https://api.telnyx.com/v2/phone_numbers?page%5Bnumber%5D=2&page%5Bsize%5D=250",
        authorization: telnyxBearer,
      },
      {
        method: "GET",
        url: "https://api.telnyx.com/v2/call_control_applications/1234567890",
        authorization: telnyxBearer,
      },
      {
        method: "GET",
        url: "https://api.telnyx.com/v2/call_control_applications/sip-999",
        authorization: telnyxBearer,
      },
    ],
  );
  assert.deepEqual(listed, {
    ok: true,
    value: [
      {
        phoneNumber: "+14155550100",
        providerNumberId: "111",
        label: null,
        capabilities: { voice: true, sms: true },
        inboundUrl: telnyxEngineIncoming,
        onTrunk: false,
      },
      {
        // A 404 on the connection means it is not a Call Control application.
        phoneNumber: "+14155550102",
        providerNumberId: "222",
        label: null,
        capabilities: { voice: true, sms: false },
        inboundUrl: null,
        onTrunk: false,
      },
      {
        phoneNumber: "+14155550103",
        providerNumberId: "333",
        label: null,
        capabilities: { voice: true, sms: false },
        inboundUrl: null,
        onTrunk: false,
      },
    ],
  });
});

test("Telnyx listNumbers: a carrier error is an Err", async (t) => {
  scriptFetch(t, () => ({ status: 500, json: { errors: [] } }));
  const listed = await telnyxAdapter.listNumbers?.({ credentials });
  assert.ok(listed !== undefined && !listed.ok);
  assert.equal(listed.error.code, "provider_error");
});

test("Telnyx setInboundUrl: assigns the number to the credential's connection", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { data: { id: "111" } } }));
  const result = await telnyxAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "111",
    url: telnyxEngineIncoming,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.deepEqual(sent, [
    {
      method: "PATCH",
      url: "https://api.telnyx.com/v2/phone_numbers/111",
      authorization: telnyxBearer,
      contentType: "application/json",
      body: JSON.stringify({ connection_id: "1234567890" }),
    },
  ]);
});

test("Telnyx setInboundUrl: clearing is unsupported and sends nothing", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await telnyxAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "111",
    url: null,
  });
  assert.ok(result !== undefined && !result.ok);
  assert.equal(result.error.code, "unsupported");
  assert.deepEqual(sent, []);
});

test("Telnyx setInboundUrl: a refused update is an Err", async (t) => {
  scriptFetch(t, () => ({ status: 422, json: { errors: [{ title: "Invalid connection" }] } }));
  const result = await telnyxAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "111",
    url: telnyxEngineIncoming,
  });
  assert.ok(result !== undefined && !result.ok);
  assert.match(result.error.message, /422/);
});

// ---- routing and status

/** Signs and parses a Telnyx body, then reads its routing key from the same request. */
function parseAndRoute(rawBody: string, endpoint: "incoming" | "status") {
  const timestamp = nowSeconds();
  const headers = {
    "telnyx-signature-ed25519": telnyxSignature(timestamp, rawBody),
    "telnyx-timestamp": timestamp,
    "content-type": "application/json",
  };
  const parsed = telnyxAdapter.parseWebhook({ rawBody, headers, credentials, url: webhookUrl });
  assert.ok(parsed.ok, "the fixture verifies");
  return {
    event: parsed.value,
    routing: telnyxAdapter.routeWebhook({ rawBody, headers, endpoint }),
  };
}

test("Telnyx routing: a hangup routes by the call the verified event names", () => {
  const { event, routing } = parseAndRoute(hangupBody, "status");
  assert.deepEqual(routing, { kind: "call", providerCallId: event.providerCallId });
});

test("Telnyx routing: an incoming call routes by the number the verified event names", () => {
  const incoming = parseInitiated("incoming");
  assert.ok(incoming.ok && incoming.value.type === "incoming_call");
  const rawBody = JSON.stringify({
    data: {
      event_type: "call.initiated",
      payload: {
        call_control_id: "v3:initiated",
        from: "+14155551234",
        to: "+14155555678",
        direction: "incoming",
        state: "parked",
      },
    },
  });
  const { event, routing } = parseAndRoute(rawBody, "incoming");
  assert.deepEqual(event, incoming.value);
  assert.deepEqual(routing, { kind: "number", dialled: incoming.value.to });
});

test("Telnyx routing: a body outside the envelope, or an empty id, routes nowhere", () => {
  const headers = { "content-type": "application/json" };
  for (const rawBody of [
    JSON.stringify({ call_control_id: "v3:flat" }),
    JSON.stringify({ data: { payload: { call_control_id: "" } } }),
    "call_control_id=v3%3Aform",
  ]) {
    assert.equal(telnyxAdapter.routeWebhook({ rawBody, headers, endpoint: "status" }), null);
  }
  assert.equal(
    telnyxAdapter.routeWebhook({
      rawBody: JSON.stringify({ data: { payload: { from: "+14155551234" } } }),
      headers,
      endpoint: "incoming",
    }),
    null,
  );
});

test("Telnyx callStatus: the words parseWebhook emits map onto call statuses", () => {
  const expected = {
    answered: "in_progress",
    completed: "completed",
    busy: "busy",
    no_answer: "no_answer",
    rejected: "rejected",
    canceled: "canceled",
  } as const;
  for (const [status, callStatus] of Object.entries(expected)) {
    assert.equal(telnyxAdapter.callStatus(status), callStatus, status);
  }
  assert.equal(telnyxAdapter.callStatus("No-Answer"), "no_answer");
  assert.equal(telnyxAdapter.callStatus("call.initiated"), null);
  assert.equal(telnyxAdapter.callStatus("machine"), null);
});

/**
 * The call status one signed Telnyx event reaches, through the adapter's own parse and map.
 *
 * The two sides once each passed their own tests while every Telnyx status mapped to
 * `null`: the parser passed `call.hangup` through raw and the table had no key for it. So
 * these run signed events through both, and the seam between them is what is checked.
 */
function callStatusFor(data: { event_type: string; payload: Readonly<Record<string, string>> }) {
  const result = parseSigned(data);
  assert.ok(result.ok && result.value.type === "status");
  return telnyxAdapter.callStatus(result.value.providerStatus);
}

test("Telnyx callStatus: a call.answered maps to in_progress", () => {
  assert.equal(
    callStatusFor({ event_type: "call.answered", payload: { call_control_id: "v3:call" } }),
    "in_progress",
  );
});

test("Telnyx callStatus: a call.hangup maps to the outcome its cause names", () => {
  const cases = [
    ["normal_clearing", "completed"],
    ["user_busy", "busy"],
    ["timeout", "no_answer"],
    ["call_rejected", "rejected"],
    ["originator_cancel", "canceled"],
  ] as const;
  for (const [cause, expected] of cases) {
    assert.equal(
      callStatusFor({
        event_type: "call.hangup",
        payload: { call_control_id: "v3:call", hangup_cause: cause },
      }),
      expected,
      cause,
    );
  }
});

test("Telnyx callStatus: a call.hangup with no cause maps to completed", () => {
  assert.equal(
    callStatusFor({ event_type: "call.hangup", payload: { call_control_id: "v3:call" } }),
    "completed",
  );
});

test("Telnyx callStatus: an outgoing call.initiated and other events are still ignored", () => {
  assert.equal(
    callStatusFor({
      event_type: "call.initiated",
      payload: { call_control_id: "v3:call", direction: "outgoing" },
    }),
    null,
  );
  assert.equal(
    callStatusFor({ event_type: "call.bridged", payload: { call_control_id: "v3:call" } }),
    null,
  );
});
