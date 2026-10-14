import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  ignoredFrame,
  parsePlivoFrame,
  plivoAdapter,
  plivoNumberToE164,
  plivoV3Signature,
} from "./plivo";
import { scriptFetch } from "../testing/fake-fetch";
import { encodeBase64Audio } from "./wire";
import type { MediaEvent } from "./types";

/**
 * Tests for Plivo's V3 signature verification and media frame parsing.
 *
 * As with the Twilio tests, the expected signature is rebuilt from Plivo's documented
 * algorithm rather than by calling the adapter, so the two only agree if the
 * implementation is actually right. That matters more here than for Twilio: Plivo's own
 * protocol reference page publishes a validator that signs `"GET " + uri + nonce`, which
 * does not match what their servers produce and would reject every valid POST. Mirroring
 * the adapter would have quietly enshrined whichever version I had written.
 */

const authToken = "test_plivo_auth_token_abcdef123456";
const authId = "MA0000000000000000000";

const credentials = { authId, authToken };

const nonce = "kjsdhfsd87sd7yisud2";

const webhookUrl = "https://voxai.example.com/telephony/plivo/status?callToken=abc123";

const statusParams = {
  CallUUID: "12345678-1234-1234-1234-123456789abc",
  CallStatus: "completed",
  Duration: "42",
  From: "+14155551234",
  To: "+14155555678",
  Event: "Hangup",
};

/**
 * Plivo's V3 signature for a POST, built independently from the documented steps.
 *
 * Written deliberately naively and separately from the adapter: strip the URL to origin and
 * path, re-append the sorted query string, add a literal `.`, then every sorted form
 * parameter as key immediately followed by value, then `.` and the nonce. HMAC-SHA256 with
 * the auth token, base64.
 */
function referencePostSignature(
  url: string,
  params: Readonly<Record<string, string>>,
  usedNonce: string,
): string {
  const parsed = new URL(url);

  const sortedQuery = [...parsed.searchParams.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");

  let signed = `${parsed.origin}${parsed.pathname}`;
  const keys = Object.keys(params).toSorted();

  if (sortedQuery.length > 0 || keys.length > 0) signed += `?${sortedQuery}`;
  if (keys.length > 0) {
    signed += ".";
    for (const key of keys) signed += key + (params[key] ?? "");
  }
  signed += `.${usedNonce}`;

  return createHmac("sha256", authToken).update(signed, "utf8").digest("base64");
}

function formBody(params: Readonly<Record<string, string>>): string {
  return new URLSearchParams(params).toString();
}

test("Plivo V3: the documented algorithm and the adapter agree", () => {
  const expected = referencePostSignature(webhookUrl, statusParams, nonce);
  const actual = plivoV3Signature("POST", webhookUrl, formBody(statusParams), nonce, authToken);
  assert.equal(actual, expected);
});

test("Plivo V3: the nonce is part of the signed string", () => {
  // Without the nonce a captured signature stays valid forever. If this passes with two
  // different nonces producing the same digest, replay protection is not wired in.
  const a = plivoV3Signature("POST", webhookUrl, formBody(statusParams), "nonce-one", authToken);
  const b = plivoV3Signature("POST", webhookUrl, formBody(statusParams), "nonce-two", authToken);
  assert.notEqual(a, b);
});

test("Plivo V3: a GET signs only the query string, not the form body", () => {
  // Plivo genuinely treats the two methods differently. Signing form parameters on a GET
  // produces a mismatch that looks like a wrong token.
  const withBody = plivoV3Signature("GET", webhookUrl, formBody(statusParams), nonce, authToken);
  const withoutBody = plivoV3Signature("GET", webhookUrl, "", nonce, authToken);
  assert.equal(withBody, withoutBody);
  // And the POST form must differ from the GET form for the same request.
  assert.notEqual(
    withBody,
    plivoV3Signature("POST", webhookUrl, formBody(statusParams), nonce, authToken),
  );
});

test("Plivo V3: a POST with no form parameters falls back to the GET shape", () => {
  assert.equal(
    plivoV3Signature("POST", webhookUrl, "", nonce, authToken),
    plivoV3Signature("GET", webhookUrl, "", nonce, authToken),
  );
});

test("Plivo webhook: a known-good signature verifies and normalises", () => {
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {
      "X-Plivo-Signature-V3": referencePostSignature(webhookUrl, statusParams, nonce),
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(
    result.ok,
    `expected verification to succeed, got ${result.ok ? "" : result.error.code}`,
  );
  assert.ok(result.value.type === "status");
  assert.equal(result.value.providerCallId, statusParams.CallUUID);
  assert.equal(result.value.providerStatus, "completed");
  assert.equal(result.value.durationSec, 42);
});

test("Plivo webhook: a tampered body is rejected", () => {
  const signature = referencePostSignature(webhookUrl, statusParams, nonce);
  const tampered = formBody({ ...statusParams, CallUUID: "99999999-9999-9999-9999-999999999999" });

  const result = plivoAdapter.parseWebhook({
    rawBody: tampered,
    headers: { "X-Plivo-Signature-V3": signature, "X-Plivo-Signature-V3-Nonce": nonce },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
  assert.equal(result.error.retryable, false);
});

test("Plivo webhook: a tampered signature is rejected", () => {
  const signature = referencePostSignature(webhookUrl, statusParams, nonce);
  const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
  assert.equal(flipped.length, signature.length);

  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Plivo-Signature-V3": flipped, "X-Plivo-Signature-V3-Nonce": nonce },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Plivo webhook: a replayed signature with a different nonce is rejected", () => {
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {
      "X-Plivo-Signature-V3": referencePostSignature(webhookUrl, statusParams, nonce),
      "X-Plivo-Signature-V3-Nonce": "a-different-nonce",
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Plivo webhook: a missing nonce header is rejected, never trusted", () => {
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Plivo-Signature-V3": referencePostSignature(webhookUrl, statusParams, nonce) },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Plivo webhook: a missing signature header is rejected", () => {
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Plivo-Signature-V3-Nonce": nonce },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Plivo webhook: the main-account signature header is accepted too", () => {
  // Plivo signs with the sub-account's token in one header and the main account's in
  // another. A workspace holding main-account credentials can only verify the second, so
  // rejecting it would break every such setup.
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {
      "X-Plivo-Signature-Ma-V3": referencePostSignature(webhookUrl, statusParams, nonce),
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(result.ok);
});

test("Plivo webhook: one valid signature among several comma-separated ones verifies", () => {
  // Plivo sends one signature per active auth token during a rotation. Checking only the
  // first would reject webhooks for whichever half of the rotation we hold.
  const valid = referencePostSignature(webhookUrl, statusParams, nonce);

  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {
      "X-Plivo-Signature-V3": `AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=,${valid}`,
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(result.ok);
});

test("Plivo webhook: several invalid comma-separated signatures are still rejected", () => {
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {
      "X-Plivo-Signature-V3":
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=,BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Plivo webhook: an answer webhook is an incoming call", () => {
  const params = {
    CallUUID: "22222222-2222-2222-2222-222222222222",
    Event: "StartApp",
    From: "+14155551234",
    To: "+14155555678",
  };
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(params),
    headers: {
      "X-Plivo-Signature-V3": referencePostSignature(webhookUrl, params, nonce),
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(result.ok);
  assert.ok(result.value.type === "incoming_call");
  assert.equal(result.value.from, "+14155551234");
});

test("Plivo numbers: bare digits become E.164", () => {
  assert.equal(plivoNumberToE164("12025550131"), "+12025550131");
  assert.equal(plivoNumberToE164("+12025550131"), "+12025550131");
  assert.equal(plivoNumberToE164("sip:alice@example.com"), "sip:alice@example.com");
});

/** Signs and parses a Plivo answer webhook for these numbers. */
function parseAnswer(numbers: { readonly From: string; readonly To: string }) {
  const params = {
    CallUUID: "33333333-3333-3333-3333-333333333333",
    Event: "StartApp",
    ...numbers,
  };
  return plivoAdapter.parseWebhook({
    rawBody: formBody(params),
    headers: {
      "X-Plivo-Signature-V3": referencePostSignature(webhookUrl, params, nonce),
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });
}

test("Plivo webhook: an answer webhook with bare numbers reports them in E.164", () => {
  // Stored numbers carry a `+`, so a bare `To` matched no workspace and every inbound
  // call was refused.
  const result = parseAnswer({ From: "14155551234", To: "14155555678" });

  assert.ok(result.ok);
  assert.ok(result.value.type === "incoming_call");
  assert.equal(result.value.to, "+14155555678");
  assert.equal(result.value.from, "+14155551234");
});

test("Plivo webhook: routing and the verified event agree on the dialled number", () => {
  // The engine routes by `routeWebhook` and then checks the verified event's `to` against
  // it, so rewriting only one side would refuse every inbound call.
  for (const To of ["14155555678", "+14155555678"]) {
    const result = parseAnswer({ From: "14155551234", To });

    assert.ok(result.ok, To);
    assert.ok(result.value.type === "incoming_call", To);
    const routing = plivoAdapter.routeWebhook({
      rawBody: formBody({ CallUUID: "33333333-3333-3333-3333-333333333333", To }),
      headers: {},
      endpoint: "incoming",
    });
    assert.deepEqual(routing, { kind: "number", dialled: result.value.to }, To);
  }
});

test("Plivo webhook: no error carries the signature or the token", () => {
  const result = plivoAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {
      "X-Plivo-Signature-V3": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  const serialised = JSON.stringify({
    message: result.error.message,
    details: result.error.details,
  });
  assert.equal(serialised.includes(authToken), false, "the auth token must never be reported");
  assert.equal(
    serialised.includes(referencePostSignature(webhookUrl, statusParams, nonce)),
    false,
    "the expected signature must never be reported",
  );
});

// ---------------------------------------------------------------- media frames

function expectEvent(text: string, streamStartMs = 0): MediaEvent {
  const event = parsePlivoFrame(text, plivoAdapter.audio, streamStartMs);
  if (event === ignoredFrame) {
    throw new Error("expected a media event, got an ignored frame");
  }
  return event;
}

test("frame: start reports linear16, not μ-law", () => {
  // The single most consequential difference from Twilio. Reading this as μ-law produces
  // audio that flows and is noise, with nothing raising an error.
  const event = expectEvent(
    JSON.stringify({
      event: "start",
      sequenceNumber: 1,
      start: {
        callId: "12345678-1234-1234-1234-123456789abc",
        streamId: "87654321-4321-4321-4321-cba987654321",
        accountId: authId,
        tracks: ["inbound"],
        mediaFormat: { encoding: "audio/x-l16", sampleRate: 8000 },
      },
      extra_headers: "agentId=agent7,sessionId=abc123",
    }),
  );

  assert.ok(event.type === "start");
  assert.equal(event.providerCallId, "12345678-1234-1234-1234-123456789abc");
  assert.equal(event.streamId, "87654321-4321-4321-4321-cba987654321");
  assert.deepEqual(event.audio, { encoding: "linear16", sampleRate: 8000 });
  assert.deepEqual(event.customParameters, { agentId: "agent7", sessionId: "abc123" });
});

test("frame: media rebases Plivo's Unix timestamp onto the stream", () => {
  // Plivo timestamps media with a wall clock, not an offset from the stream's start. Passing
  // it through unchanged would put every chunk 1.7 trillion milliseconds into the call.
  const audio = new Uint8Array([0x01, 0x80, 0xff, 0x7f]);
  const streamStart = 1_705_312_200_000;

  const event = expectEvent(
    JSON.stringify({
      event: "media",
      sequenceNumber: 42,
      streamId: "87654321-4321-4321-4321-cba987654321",
      media: {
        track: "inbound",
        // A string on the wire, hence the coercion in the schema.
        timestamp: String(streamStart + 340),
        chunk: 41,
        payload: encodeBase64Audio(audio),
      },
    }),
    streamStart,
  );

  assert.ok(event.type === "audio");
  assert.deepEqual([...event.chunk.data], [...audio]);
  assert.equal(event.chunk.timestampMs, 340);
  assert.equal(event.chunk.encoding, "linear16");
});

test("frame: a media timestamp before the recorded start clamps to zero", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "media",
      streamId: "s1",
      media: { timestamp: "1000", payload: encodeBase64Audio(new Uint8Array([1])) },
    }),
    5000,
  );
  assert.ok(event.type === "audio");
  assert.equal(event.chunk.timestampMs, 0);
});

test("frame: playedStream is Plivo's mark_reached", () => {
  // Different name, same barge-in mechanism as Twilio's `mark`.
  const event = expectEvent(
    JSON.stringify({
      event: "playedStream",
      sequenceNumber: 75,
      streamId: "87654321-4321-4321-4321-cba987654321",
      name: "greeting-complete",
    }),
  );
  assert.ok(event.type === "mark_reached");
  assert.equal(event.name, "greeting-complete");
});

test("frame: clearedAudio is acknowledged silently, not as an error", () => {
  // Plivo confirms a clear; there is no `MediaEvent` for it and the engine does not wait on
  // it, so it must be dropped rather than reported as an unrecognised frame.
  const event = parsePlivoFrame(
    JSON.stringify({ event: "clearedAudio", sequenceNumber: 80, streamId: "s1" }),
  );
  assert.equal(event, ignoredFrame);
});

test("frame: dtmf reports the digit", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "dtmf",
      sequenceNumber: 50,
      streamId: "s1",
      dtmf: { track: "inbound", digit: "5", timestamp: "1705312250000" },
    }),
    1_705_312_200_000,
  );
  assert.ok(event.type === "dtmf");
  assert.equal(event.digit, "5");
  assert.equal(event.timestampMs, 50_000);
});

test("frame: malformed JSON yields an error event rather than throwing", () => {
  const event = expectEvent("}{");
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

test("frame: an unrecognised event yields an error event rather than throwing", () => {
  const event = expectEvent(JSON.stringify({ event: "stop", streamId: "s1" }));
  // Notable: Plivo sends no `stop` frame at all — the socket closing is the end of the
  // stream — so a frame claiming to be one is not something we recognise.
  assert.ok(event.type === "error");
});

test("frame: a media frame missing its payload yields an error, not undefined audio", () => {
  const event = expectEvent(
    JSON.stringify({ event: "media", streamId: "s1", media: { timestamp: "10" } }),
  );
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

// -------------------------------------------------------------------------- xml

async function answerMarkup(
  streamUrl: string,
  customParameters: Readonly<Record<string, string>>,
): Promise<{ readonly body: string; readonly contentType: string }> {
  const answer = await plivoAdapter.answerIncoming({
    providerCallId: "e4a1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b",
    streamUrl,
    customParameters,
    credentials: {},
  });
  assert.ok(answer.ok && answer.value.kind === "respond", "Plivo answers in the response body");
  return answer.value;
}

test("xml: the stream instruction declares linear16 and holds the call open", async () => {
  const { body, contentType } = await answerMarkup(
    "wss://voxai.example.com/media?callId=7&token=abc",
    { agentId: "agent7" },
  );

  assert.match(contentType, /xml/);
  // The URL is element text in Plivo's dialect, not an attribute as in TwiML.
  assert.ok(body.includes(">wss://voxai.example.com/media?callId=7&amp;token=abc</Stream>"));
  assert.ok(body.includes('bidirectional="true"'));
  // Without this the call races past the stream instead of being held by it.
  assert.ok(body.includes('keepCallAlive="true"'));
  // Relying on Plivo's default here would be relying on the one value whose mismatch is
  // inaudible.
  assert.ok(body.includes('contentType="audio/x-l16;rate=8000"'));
  assert.ok(body.includes('extraHeaders="agentId=agent7"'));
});

test("xml: custom parameters Plivo cannot express are dropped, not sent malformed", async () => {
  // `extraHeaders` allows only alphanumerics. Sending a value with a dash makes Plivo reject
  // the call, which is worse than losing a convenience parameter — the signed token on the
  // stream URL is what actually identifies the call.
  const { body } = await answerMarkup("wss://voxai.example.com/media", { "agent-id": "agent_7" });
  assert.equal(body.includes("extraHeaders"), false);
});

test("registry: the adapter declares linear16 at 8kHz", () => {
  assert.deepEqual(plivoAdapter.audio, { encoding: "linear16", sampleRate: 8000 });
  assert.equal(plivoAdapter.providerId, "plivo");
});

test("dialling: an empty call id is refused rather than sent to Plivo", async () => {
  // Plivo treats `DELETE /Call/` with no uuid as "hang up every call on the account". This
  // is the guard that keeps an empty string from reaching that URL, and it must fail before
  // any network call is made.
  const result = await plivoAdapter.endCall({ providerCallId: "", credentials });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_input");
});

const plivoAccount = `https://api.plivo.com/v1/Account/${authId}`;
const plivoAuth = `Basic ${Buffer.from(`${authId}:${authToken}`).toString("base64")}`;
const plivoEngineIncoming = "https://engine.voxai.example.com/webhook/plivo/incoming";

type PlivoNumberJson = {
  readonly number: string;
  readonly alias: string;
  readonly application: string | null;
  readonly voice_enabled: boolean;
  readonly sms_enabled: boolean;
};

function plivoNumber(overrides: Partial<PlivoNumberJson>): PlivoNumberJson {
  return {
    number: "14155550100",
    alias: "Front desk",
    application: null,
    voice_enabled: true,
    sms_enabled: true,
    ...overrides,
  };
}

function plivoPage(objects: readonly unknown[], next: string | null) {
  return { api_id: "a1", meta: { limit: 20, next, offset: 0, previous: null }, objects };
}

test("Plivo listNumbers: pages by offset and resolves each application's answer_url", async (t) => {
  const sent = scriptFetch(t, (request) => {
    if (request.url === `${plivoAccount}/Number/?limit=20&offset=0`) {
      return {
        json: plivoPage(
          [plivoNumber({ application: `/v1/Account/${authId}/Application/111/` })],
          `/v1/Account/${authId}/Number/?limit=20&offset=20`,
        ),
      };
    }
    if (request.url === `${plivoAccount}/Number/?limit=20&offset=20`) {
      return {
        json: plivoPage(
          [plivoNumber({ number: "14155550102", alias: "", sms_enabled: false })],
          null,
        ),
      };
    }
    return {
      json: plivoPage(
        [{ app_id: "111", app_name: "voxai-engine", answer_url: plivoEngineIncoming }],
        null,
      ),
    };
  });

  const listed = await plivoAdapter.listNumbers?.({ credentials });

  assert.deepEqual(
    sent.map(({ method, url, authorization }) => ({ method, url, authorization })),
    [
      { method: "GET", url: `${plivoAccount}/Number/?limit=20&offset=0`, authorization: plivoAuth },
      {
        method: "GET",
        url: `${plivoAccount}/Number/?limit=20&offset=20`,
        authorization: plivoAuth,
      },
      {
        method: "GET",
        url: `${plivoAccount}/Application/?limit=20&offset=0`,
        authorization: plivoAuth,
      },
    ],
  );
  assert.deepEqual(listed, {
    ok: true,
    value: [
      {
        phoneNumber: "+14155550100",
        providerNumberId: "14155550100",
        label: "Front desk",
        capabilities: { voice: true, sms: true },
        inboundUrl: plivoEngineIncoming,
        onTrunk: false,
      },
      {
        phoneNumber: "+14155550102",
        providerNumberId: "14155550102",
        label: null,
        capabilities: { voice: true, sms: false },
        inboundUrl: null,
        onTrunk: false,
      },
    ],
  });
});

test("Plivo listNumbers: a carrier error is an Err", async (t) => {
  scriptFetch(t, () => ({ status: 500, json: { error: "boom" } }));
  const listed = await plivoAdapter.listNumbers?.({ credentials });
  assert.ok(listed !== undefined && !listed.ok);
  assert.equal(listed.error.code, "provider_error");
});

test("Plivo setInboundUrl: reuses an application already answering at the URL", async (t) => {
  const sent = scriptFetch(t, (request) =>
    request.method === "GET"
      ? {
          json: plivoPage(
            [
              { app_id: 222, app_name: "other", answer_url: "https://other.example.com/a" },
              { app_id: 333, app_name: "voxai-engine", answer_url: plivoEngineIncoming },
            ],
            null,
          ),
        }
      : { status: 202, json: { message: "changed" } },
  );

  const result = await plivoAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "14155550100",
    url: plivoEngineIncoming,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.deepEqual(sent, [
    {
      method: "GET",
      url: `${plivoAccount}/Application/?limit=20&offset=0`,
      authorization: plivoAuth,
      contentType: "application/json",
      body: null,
    },
    {
      method: "POST",
      url: `${plivoAccount}/Number/14155550100/`,
      authorization: plivoAuth,
      contentType: "application/json",
      body: JSON.stringify({ app_id: "333" }),
    },
  ]);
});

test("Plivo setInboundUrl: creates an application with a free name and the status URL", async (t) => {
  const sent = scriptFetch(t, (request) => {
    if (request.method === "GET") {
      return {
        json: plivoPage(
          [{ app_id: "444", app_name: "voxai-engine", answer_url: "https://old.example.com/x" }],
          null,
        ),
      };
    }
    if (request.url.endsWith("/Application/")) {
      return { status: 201, json: { message: "created", app_id: "555" } };
    }
    return { status: 202, json: { message: "changed" } };
  });

  const result = await plivoAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "+14155550100",
    url: plivoEngineIncoming,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.deepEqual(
    sent.slice(1).map(({ method, url, body }) => ({
      method,
      url,
      body: body === null ? null : JSON.parse(body),
    })),
    [
      {
        method: "POST",
        url: `${plivoAccount}/Application/`,
        body: {
          app_name: "voxai-engine-2",
          answer_url: plivoEngineIncoming,
          answer_method: "POST",
          hangup_url: "https://engine.voxai.example.com/webhook/plivo/status",
          hangup_method: "POST",
        },
      },
      { method: "POST", url: `${plivoAccount}/Number/14155550100/`, body: { app_id: "555" } },
    ],
  );
});

test("Plivo setInboundUrl: clearing is unsupported and sends nothing", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await plivoAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "14155550100",
    url: null,
  });
  assert.ok(result !== undefined && !result.ok);
  assert.equal(result.error.code, "unsupported");
  assert.deepEqual(sent, []);
});

test("Plivo setInboundUrl: a refused number update is an Err", async (t) => {
  scriptFetch(t, (request) =>
    request.method === "GET"
      ? { json: plivoPage([{ app_id: "1", app_name: "a", answer_url: plivoEngineIncoming }], null) }
      : { status: 404, json: { error: "not found" } },
  );
  const result = await plivoAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "14155550100",
    url: plivoEngineIncoming,
  });
  assert.ok(result !== undefined && !result.ok);
  assert.match(result.error.message, /404/);
});

// ---- routing and status

/** Verifies a signed form webhook, then reads its routing key from the same request. */
function parseAndRoute(params: Readonly<Record<string, string>>, endpoint: "incoming" | "status") {
  const rawBody = formBody(params);
  const headers = {
    "X-Plivo-Signature-V3": referencePostSignature(webhookUrl, params, nonce),
    "X-Plivo-Signature-V3-Nonce": nonce,
  };
  const parsed = plivoAdapter.parseWebhook({ rawBody, headers, credentials, url: webhookUrl });
  assert.ok(parsed.ok, "the fixture verifies");
  return {
    event: parsed.value,
    routing: plivoAdapter.routeWebhook({ rawBody, headers, endpoint }),
  };
}

test("Plivo routing: a status callback routes by the call the verified event names", () => {
  const { event, routing } = parseAndRoute(statusParams, "status");
  assert.deepEqual(routing, { kind: "call", providerCallId: event.providerCallId });
});

test("Plivo routing: an answer webhook routes by the number the verified event names", () => {
  const { event, routing } = parseAndRoute(
    {
      CallUUID: "22222222-2222-2222-2222-222222222222",
      Event: "StartApp",
      From: "+14155551234",
      To: "+14155555678",
    },
    "incoming",
  );
  assert.ok(event.type === "incoming_call");
  assert.deepEqual(routing, { kind: "number", dialled: event.to });
});

test("Plivo routing: the Record API callback routes by its call_uuid", () => {
  const { event, routing } = parseAndRoute(
    {
      call_uuid: "live-uuid",
      record_url: "https://media.plivo.com/recording.mp3",
      recording_duration: "42",
    },
    "status",
  );
  assert.equal(event.type, "recording_ready");
  assert.deepEqual(routing, { kind: "call", providerCallId: "live-uuid" });
});

test("Plivo routing: an empty or missing key routes nowhere", () => {
  const headers = {};
  assert.equal(
    plivoAdapter.routeWebhook({ rawBody: "CallUUID=&call_uuid=", headers, endpoint: "status" }),
    null,
  );
  assert.equal(
    plivoAdapter.routeWebhook({ rawBody: "From=14155551234", headers, endpoint: "incoming" }),
    null,
  );
});

test("Plivo callStatus: every status in its table maps", () => {
  const expected = {
    queued: "queued",
    initiated: "initiated",
    ringing_initiated: "initiated",
    ringing: "ringing",
    early_media: "ringing",
    in_progress: "in_progress",
    answered: "in_progress",
    in_progress_answered: "in_progress",
    completed: "completed",
    hangup: "completed",
    no_answer: "no_answer",
    timeout: "no_answer",
    busy: "busy",
    rejected: "rejected",
    declined: "rejected",
    canceled: "canceled",
    cancelled: "canceled",
    failed: "failed",
  } as const;
  for (const [status, callStatus] of Object.entries(expected)) {
    assert.equal(plivoAdapter.callStatus(status), callStatus, status);
  }
});

test("Plivo callStatus: spelling variants map the same, and an unknown word maps to null", () => {
  assert.equal(plivoAdapter.callStatus("No-Answer"), "no_answer");
  assert.equal(plivoAdapter.callStatus("in progress"), "in_progress");
  assert.equal(plivoAdapter.callStatus("machine"), null);
});
