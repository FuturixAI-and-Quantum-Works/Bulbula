import assert from "node:assert/strict";
import { test } from "node:test";
import { audioProfileFor } from "@voxai/core";
import { installFakeWebSocket, onlySocket, settle } from "../testing/fake-socket";
import { implementedTelephonyAdapters, telephonyFor } from "./registry";
import { encodeBase64Audio } from "./wire";
import { parseWebFrame, webAdapter } from "./web";

/**
 * Tests for the browser-call adapter and the adapter registry.
 *
 * The point of most of these is that the unsupported operations fail *loudly*. A `placeCall`
 * that resolved quietly would leave the engine waiting for a media stream that never opens,
 * and the only symptom would be a call stuck in `queued` with nothing in any log — so
 * "returns an error" is the behaviour under test, not an incidental detail.
 */

test("web: placeCall refuses, because the browser opens the stream", async () => {
  const result = await webAdapter.placeCall({
    to: "+14155551234",
    from: "+14155555678",
    credentials: {},
    streamUrl: "wss://voxai.example.com/media",
    statusCallbackUrl: "https://voxai.example.com/status",
    maxDurationSec: 600,
    record: false,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_state");
  // Not retryable: retrying cannot help, the call has to be started differently.
  assert.equal(result.error.retryable, false);
  assert.match(result.error.message, /browser/i);
});

test("web: transferCall refuses, because there is no carrier leg", async () => {
  const result = await webAdapter.transferCall({
    providerCallId: "call-1",
    to: "+14155551234",
    mode: "cold",
    engineOrigin: "https://engine.voxai.test",
    credentials: {},
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_state");
});

test("web: endCall refuses and points at the media session instead", async () => {
  const result = await webAdapter.endCall({ providerCallId: "call-1", credentials: {} });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_state");
});

test("web: parseWebhook refuses rather than treating an unsigned request as trusted", () => {
  // This provider has no signature scheme, which must not become a reason to trust the
  // request. "No webhooks" turning into "unverified webhooks accepted" is exactly how an
  // endpoint becomes an open relay.
  const result = webAdapter.parseWebhook({
    rawBody: '{"event":"anything"}',
    headers: {},
    credentials: {},
    url: "https://voxai.example.com/telephony/web",
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

// ---- routing and status

test("web: no webhook routes to a workspace, and no status maps", () => {
  for (const endpoint of ["incoming", "status"] as const) {
    assert.equal(
      webAdapter.routeWebhook({
        rawBody: JSON.stringify({ CallSid: "call-1", To: "+14155551234", to: "+14155551234" }),
        headers: { "content-type": "application/json" },
        endpoint,
      }),
      null,
    );
  }
  assert.equal(webAdapter.callStatus("completed"), null);
  assert.equal(webAdapter.callStatus("in-progress"), null);
});

test("web: no number methods are declared at all", () => {
  // Left off rather than present-and-failing, so the UI can tell there are no numbers here.
  assert.equal(webAdapter.listNumbers, undefined);
  assert.equal(webAdapter.setInboundUrl, undefined);
});

test("web: the audio profile is 16kHz, above telephone quality", () => {
  // No PSTN leg means no 8kHz downsample. Worth knowing when comparing a browser test call
  // against how the same agent sounds on a phone.
  assert.deepEqual(webAdapter.audio, { encoding: "linear16", sampleRate: 16000 });
});

test("web frame: start reports the call and its 16kHz profile", () => {
  const event = parseWebFrame(
    JSON.stringify({
      event: "start",
      callId: "call-1",
      streamId: "stream-1",
      customParameters: { agentId: "agent-7" },
    }),
  );
  assert.ok(event.type === "start");
  assert.equal(event.providerCallId, "call-1");
  assert.deepEqual(event.audio, { encoding: "linear16", sampleRate: 16000 });
  // A browser call has no number on either end, and the contract models that as absent
  // rather than as a placeholder.
  assert.equal("from" in event, false);
  assert.equal("to" in event, false);
});

test("web frame: media carries the browser's own capture timestamp", () => {
  const audio = new Uint8Array([1, 2, 3, 4]);
  const event = parseWebFrame(
    JSON.stringify({
      event: "media",
      media: { timestamp: 120, payload: encodeBase64Audio(audio) },
    }),
  );
  assert.ok(event.type === "audio");
  assert.deepEqual([...event.chunk.data], [...audio]);
  assert.equal(event.chunk.timestampMs, 120);
  assert.equal(event.chunk.sampleRate, 16000);
});

test("web frame: mark round-trips, so barge-in works the same as on a carrier", () => {
  const event = parseWebFrame(JSON.stringify({ event: "mark", mark: { name: "greeting-end" } }));
  assert.ok(event.type === "mark_reached");
  assert.equal(event.name, "greeting-end");
});

test("web frame: a hand-written frame is rejected as firmly as a carrier's", () => {
  // This socket is reachable by anything a user can point at it. The client is our code; the
  // connection is not trusted because of that.
  const event = parseWebFrame(JSON.stringify({ event: "media", media: { timestamp: "x" } }));
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

test("web frame: malformed JSON yields an error event rather than throwing", () => {
  const event = parseWebFrame("not json at all");
  assert.ok(event.type === "error");
});

test("web session: a live event reaches the browser as a server frame", async () => {
  const restore = installFakeWebSocket();
  try {
    const session = webAdapter.attachMediaSocket({
      socket: new WebSocket("wss://engine.example.com/media/call-1"),
      signal: new AbortController().signal,
    });
    await settle();

    await session.publish?.({ event: "user_speech", text: "hello" });
    await session.publish?.({
      event: "ended",
      ended: { status: "failed", hangupReason: "provider_failure", message: "No key." },
    });

    assert.deepEqual(onlySocket().sentJson(), [
      { event: "user_speech", text: "hello" },
      {
        event: "ended",
        ended: { status: "failed", hangupReason: "provider_failure", message: "No key." },
      },
    ]);
  } finally {
    restore();
  }
});

// -------------------------------------------------------------------- registry

test("registry: the implemented providers resolve to their adapters", () => {
  for (const id of ["twilio", "plivo", "telnyx", "exotel", "vonage", "web"]) {
    const adapter = telephonyFor(id);
    assert.ok(adapter !== undefined, `${id} should have an adapter`);
    assert.equal(adapter.providerId, id);
  }
});

test("registry: unimplemented providers resolve to undefined, not to a stub", () => {
  // A stub returning `err("internal")` would satisfy the type and then look implemented to
  // every caller: the UI would offer a SIP trunk, a user would connect it, and the first call
  // would fail with a message that reads like our bug rather than a missing feature.
  assert.equal(telephonyFor("sip"), undefined);
});

test("registry: an unknown id resolves to undefined rather than throwing", () => {
  // Ids arrive from stored agent configs, which may name a provider that no longer exists.
  // That has to surface as a validation error, not crash a worker mid-call.
  assert.equal(telephonyFor("not-a-provider"), undefined);
});

test("registry: every adapter's audio profile matches its registry entry", () => {
  // The engine picks its transcode path from the registry rather than from the adapter, so an
  // adapter that disagreed with its own entry would have its audio decoded as the wrong
  // format — the failure that flows perfectly and sounds like noise.
  for (const adapter of implementedTelephonyAdapters) {
    assert.deepEqual(
      adapter.audio,
      audioProfileFor(adapter.providerId),
      `${adapter.providerId} disagrees with its registry entry`,
    );
  }
});
