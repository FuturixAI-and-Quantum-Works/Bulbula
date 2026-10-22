import assert from "node:assert/strict";
import { test } from "node:test";
import { implementedTelephonyAdapters } from "./registry";
import {
  engineOrigin,
  matchMediaStreamPath,
  matchTelephonyWebhookPath,
  mediaStreamUrl,
  telephonyWebhookUrl,
} from "./routes";

test("every adapter's webhook URLs route back to that adapter and kind", () => {
  for (const { providerId } of implementedTelephonyAdapters) {
    for (const kind of ["incoming", "status"] as const) {
      const url = new URL(telephonyWebhookUrl("https://engine.example.com", providerId, kind));
      assert.deepEqual(matchTelephonyWebhookPath(url.pathname), { provider: providerId, kind });
    }
  }
});

test("the inbound webhook is /webhook/:provider/incoming", () => {
  assert.equal(
    telephonyWebhookUrl("https://engine.example.com", "twilio", "incoming"),
    "https://engine.example.com/webhook/twilio/incoming",
  );
});

test("the old /telephony/inbound path does not route", () => {
  assert.equal(matchTelephonyWebhookPath("/telephony/inbound"), null);
});

test("a webhook path with an unknown kind does not route", () => {
  assert.equal(matchTelephonyWebhookPath("/webhook/twilio/answer"), null);
});

test("a bare Render hostname becomes an https origin", () => {
  assert.equal(engineOrigin("voxai-engine.onrender.com"), "https://voxai-engine.onrender.com");
  assert.equal(
    telephonyWebhookUrl("voxai-engine.onrender.com/", "plivo", "incoming"),
    "https://voxai-engine.onrender.com/webhook/plivo/incoming",
  );
});

test("a local http origin keeps its scheme and loses a trailing slash", () => {
  assert.equal(engineOrigin("http://localhost:3001/"), "http://localhost:3001");
});

test("the media stream URL carries its token in the path, since Twilio drops the query", () => {
  const callId = "11111111-1111-4111-8111-111111111111";
  const url = new URL(mediaStreamUrl("https://engine.example.com", callId, "123.sig"));
  assert.equal(url.protocol, "wss:");
  assert.equal(url.search, "");
  assert.deepEqual(matchMediaStreamPath(url.pathname), { callId, pathToken: "123.sig" });
});

test("a media path without a token segment still matches, for the query form", () => {
  const callId = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(matchMediaStreamPath(`/media/${callId}`), { callId, pathToken: null });
  assert.equal(matchMediaStreamPath(`/media/${callId}/a/b`), null);
});

test("a local http engine gets a ws media URL", () => {
  assert.equal(
    mediaStreamUrl("http://localhost:3001", "abc", "t"),
    "ws://localhost:3001/media/abc/t",
  );
});
