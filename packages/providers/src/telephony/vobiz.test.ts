import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { scriptFetch } from "../testing/fake-fetch";
import { installFakeWebSocket, onlySocket, settle } from "../testing/fake-socket";
import { parsePlivoFrame } from "./plivo";
import { vobizAdapter, vobizWebhookToken } from "./vobiz";

/**
 * Vobiz on the shared Plivo-family code: its header auth, its two ways of proving a
 * callback, and the frames and number APIs where it differs from Plivo.
 *
 * Signatures are rebuilt from Vobiz's documented algorithm here rather than by calling the
 * adapter, so the two only agree if the implementation is right.
 */

const authId = "MA_TEST1234";
const authToken = "vobiz-test-token";
const credentials = { authId, authToken };
const account = `https://api.vobiz.ai/api/v1/Account/${authId}`;
const statusUrl = "https://engine.example.com/webhook/vobiz/status";
const nonce = "12345678901234567890";

function formBody(fields: Readonly<Record<string, string>>): string {
  return new URLSearchParams(fields).toString();
}

/** V3 per Vobiz's docs: base64 HMAC-SHA256 of the URL without its query, ".", the nonce. */
function referenceV3(url: string, key: string): string {
  const parsed = new URL(url);
  return createHmac("sha256", key)
    .update(`${parsed.origin}${parsed.pathname}.${nonce}`)
    .digest("base64");
}

const hangup = {
  CallUUID: "9a0e0208-d01a-4572-9a04-fe583a05ac53",
  Event: "Hangup",
  CallStatus: "completed",
  Duration: "42",
};

test("a call is placed with Vobiz's auth headers, the engine's answer URL and a tokened hangup URL", async (t) => {
  const sent = scriptFetch(t, () => ({
    json: { api_id: "a", message: "Call fired", request_uuid: "req-1" },
  }));

  const placed = await vobizAdapter.placeCall({
    to: "+919123456789",
    from: "+918023456789",
    credentials,
    streamUrl: "wss://engine.example.com/media/call-1/token",
    answerUrl: "https://engine.example.com/telephony/vobiz/answer/call-1/token",
    statusCallbackUrl: statusUrl,
    maxDurationSec: 600,
    record: false,
  });

  assert.deepEqual(placed, { ok: true, value: { providerCallId: "req-1" } });
  const [request] = sent;
  assert.equal(request?.url, `${account}/Call/`);
  assert.equal(request?.headers["x-auth-id"], authId);
  assert.equal(request?.headers["x-auth-token"], authToken);
  assert.equal(request?.authorization, null);
  const body = JSON.parse(request?.body ?? "{}");
  assert.equal(body.answer_url, "https://engine.example.com/telephony/vobiz/answer/call-1/token");
  assert.equal(body.hangup_url, `${statusUrl}?vt=${vobizWebhookToken(credentials)}`);
  assert.equal(body.time_limit, 600);
});

test("a call without an answer URL is refused before Vobiz is asked", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const placed = await vobizAdapter.placeCall({
    to: "+919123456789",
    from: "+918023456789",
    credentials,
    streamUrl: "wss://engine.example.com/media/call-1/token",
    statusCallbackUrl: statusUrl,
    maxDurationSec: 600,
    record: false,
  });
  assert.equal(placed.ok, false);
  assert.equal(sent.length, 0);
});

test("an unsigned callback carrying Bulbula's token is accepted", () => {
  const parsed = vobizAdapter.parseWebhook({
    rawBody: formBody(hangup),
    headers: {},
    credentials,
    url: `${statusUrl}?vt=${vobizWebhookToken(credentials)}`,
  });
  assert.deepEqual(parsed, {
    ok: true,
    value: {
      type: "status",
      providerCallId: hangup.CallUUID,
      providerStatus: "completed",
      durationSec: 42,
    },
  });
});

test("a callback with Vobiz's V3 signature is accepted, from either account's header", () => {
  for (const header of ["X-Vobiz-Signature-V3", "X-Vobiz-Signature-MA-V3"]) {
    const parsed = vobizAdapter.parseWebhook({
      rawBody: formBody(hangup),
      headers: { [header]: referenceV3(statusUrl, authToken), "X-Vobiz-Signature-V3-Nonce": nonce },
      credentials,
      url: statusUrl,
    });
    assert.equal(parsed.ok, true, header);
  }
});

test("a callback with neither proof, a wrong token or a wrong signature is refused", () => {
  const attempts = [
    { headers: {}, url: statusUrl },
    { headers: {}, url: `${statusUrl}?vt=forged` },
    {
      headers: {
        "X-Vobiz-Signature-V3": referenceV3(statusUrl, "another-token"),
        "X-Vobiz-Signature-V3-Nonce": nonce,
      },
      url: statusUrl,
    },
  ];
  for (const attempt of attempts) {
    const parsed = vobizAdapter.parseWebhook({
      rawBody: formBody(hangup),
      headers: attempt.headers,
      credentials,
      url: attempt.url,
    });
    assert.equal(parsed.ok ? "accepted" : parsed.error.code, "forbidden", attempt.url);
  }
});

test("the answer webhook is an incoming call even though Vobiz sends a status with it", () => {
  const parsed = vobizAdapter.parseWebhook({
    rawBody: formBody({
      CallUUID: "c-1",
      Event: "StartApp",
      CallStatus: "in-progress",
      From: "919123456789",
      To: "918023456789",
    }),
    headers: {},
    credentials,
    url: `https://engine.example.com/webhook/vobiz/incoming?vt=${vobizWebhookToken(credentials)}`,
  });
  assert.deepEqual(parsed, {
    ok: true,
    value: {
      type: "incoming_call",
      providerCallId: "c-1",
      from: "+919123456789",
      to: "+918023456789",
    },
  });
});

test("Vobiz's checkpoint echo, which names no stream, reaches the engine as a mark", () => {
  // The family's one frame parser serves both carriers.
  assert.deepEqual(
    parsePlivoFrame(JSON.stringify({ event: "playedStream", name: "utterance-3" })),
    {
      type: "mark_reached",
      name: "utterance-3",
    },
  );
});

test("outbound audio names the stream once Vobiz's start frame has arrived", async (t) => {
  const restore = installFakeWebSocket();
  t.after(restore);
  const controller = new AbortController();
  const session = vobizAdapter.attachMediaSocket({
    socket: new WebSocket("wss://engine.example.com/media/c-1/token"),
    signal: controller.signal,
  });
  await settle();
  const socket = onlySocket();
  const start = JSON.stringify({
    sequenceNumber: 0,
    event: "start",
    start: {
      callId: "c-1",
      streamId: "s-1",
      accountId: "500025",
      tracks: ["inbound"],
      mediaFormat: { encoding: "audio/x-l16", sampleRate: 8000 },
    },
    extra_headers: "{}",
  });
  socket.receive(start);

  await session.writeAudio({
    data: new Uint8Array(320),
    encoding: "linear16",
    sampleRate: 8000,
    timestampMs: 0,
  });
  const [played] = socket.sentJson();
  assert.equal(played?.["event"], "playAudio");
  assert.equal(played?.["streamId"], "s-1");
  controller.abort();
});

test("numbers are listed by page and routed through an application", async (t) => {
  const engineIncoming = "https://engine.example.com/webhook/vobiz/incoming";
  const tokened = `${engineIncoming}?vt=${vobizWebhookToken(credentials)}`;
  const sent = scriptFetch(t, (request) => {
    if (request.url.startsWith(`${account}/numbers?page=1`)) {
      return {
        json: {
          items: [
            {
              e164: "+918023456789",
              capabilities: { voice: true, sms: false },
              application_id: "111",
            },
          ],
          page: 1,
          per_page: 25,
          total: 1,
        },
      };
    }
    if (request.url.startsWith(`${account}/Application/`) && request.method === "GET") {
      return {
        json: {
          meta: { next: null },
          objects: [{ app_id: "111", app_name: "voxai-engine", answer_url: tokened }],
        },
      };
    }
    return { json: { message: "Number attached to application" } };
  });

  const listed = await vobizAdapter.listNumbers?.({ credentials });
  assert.deepEqual(listed, {
    ok: true,
    value: [
      {
        phoneNumber: "+918023456789",
        providerNumberId: "+918023456789",
        label: null,
        capabilities: { voice: true, sms: false },
        inboundUrl: tokened,
        onTrunk: false,
      },
    ],
  });

  const routed = await vobizAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "+918023456789",
    url: engineIncoming,
  });
  assert.deepEqual(routed, { ok: true, value: undefined });
  const attach = sent.at(-1);
  assert.equal(attach?.method, "POST");
  assert.equal(attach?.url, `${account}/numbers/%2B918023456789/application`);
  assert.deepEqual(JSON.parse(attach?.body ?? "{}"), { application_id: "111" });
});
