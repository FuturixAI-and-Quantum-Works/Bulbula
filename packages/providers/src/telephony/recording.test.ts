import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { exotelAdapter } from "./exotel";
import { plivoAdapter, plivoV3Signature } from "./plivo";
import { telnyxAdapter } from "./telnyx";
import { twilioAdapter } from "./twilio";
import type { PlaceCallParams, TelephonyAdapter } from "./types";

/**
 * Whether each carrier is asked to record, per `PlaceCallParams.record`.
 *
 * Twilio, Telnyx and Exotel take a flag on the dial request. Plivo has none, so it records
 * through `startRecording` once the call is live, and its callback is parsed here too.
 */

type Captured = { readonly url: string; readonly body: string };

/** Records every request and answers with one body carrying every carrier's call id field. */
function captureFetch(t: TestContext): Captured[] {
  const captured: Captured[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    captured.push({ url: String(input), body: z.string().parse(init?.body ?? "") });
    return Response.json(
      {
        sid: "CA1",
        request_uuid: "req-1",
        data: { call_control_id: "v3:ctrl-1", call_leg_id: "leg-1", call_session_id: "session-1" },
        Call: { Sid: "exo-1" },
      },
      { status: 201 },
    );
  });
  return captured;
}

const credentials = {
  accountSid: "AC00000000000000000000000000000000",
  authToken: "auth-token-not-a-secret",
  apiKey: "KEY_test",
  apiToken: "api-token-not-a-secret",
  subdomain: "api.in.exotel.com",
  webhookSecret: "exotel-webhook-secret-not-a-secret-123",
  connectionId: "1234567890",
  authId: "MA0000000000000000000",
};

function dial(record: boolean): PlaceCallParams {
  return {
    to: "+14155550123",
    from: "+14155550100",
    credentials,
    streamUrl: "wss://engine.voxai.test/media/call-1?token=abc",
    statusCallbackUrl: "https://engine.voxai.test/webhook/carrier/status",
    maxDurationSec: 600,
    record,
  };
}

/** How each flag-based carrier spells "record this call" in its dial request. */
const recordFlags: readonly {
  readonly name: string;
  readonly adapter: TelephonyAdapter;
  readonly records: (body: string) => boolean;
}[] = [
  {
    name: "twilio",
    adapter: twilioAdapter,
    records: (body) => new URLSearchParams(body).get("Record") === "true",
  },
  {
    name: "telnyx",
    adapter: telnyxAdapter,
    records: (body) =>
      z.object({ record: z.literal("record-from-answer") }).safeParse(JSON.parse(body)).success,
  },
  {
    name: "exotel",
    adapter: exotelAdapter,
    records: (body) => new URLSearchParams(body).get("Record") === "true",
  },
];

for (const carrier of recordFlags) {
  test(`${carrier.name}: the dial asks to record only when told to`, async (t) => {
    const captured = captureFetch(t);

    const recorded = await carrier.adapter.placeCall(dial(true));
    const unrecorded = await carrier.adapter.placeCall(dial(false));

    assert.ok(recorded.ok && unrecorded.ok);
    assert.equal(carrier.records(captured[0]?.body ?? ""), true, "record: true asks to record");
    assert.equal(carrier.records(captured[1]?.body ?? ""), false, "record: false does not");
    assert.equal(carrier.adapter.startRecording, undefined, "the dial flag is the only path");
  });
}

test("plivo: recording starts on the live call, for the whole call", async (t) => {
  const captured = captureFetch(t);
  const startRecording = plivoAdapter.startRecording;
  assert.ok(startRecording !== undefined, "Plivo has no dial flag, so it records after answer");

  const started = await startRecording({
    providerCallId: "live-uuid",
    credentials,
    maxDurationSec: 600,
    callbackUrl: "https://engine.voxai.test/webhook/plivo/status",
  });

  assert.ok(started.ok);
  assert.equal(
    captured[0]?.url,
    "https://api.plivo.com/v1/Account/MA0000000000000000000/Call/live-uuid/Record/",
  );
  assert.deepEqual(JSON.parse(captured[0]?.body ?? ""), {
    // Plivo's default is 60 seconds, which would cut off every longer call.
    time_limit: 600,
    file_format: "mp3",
    callback_url: "https://engine.voxai.test/webhook/plivo/status",
    callback_method: "POST",
  });
});

test("plivo: the Record API's callback is a recording for the call", () => {
  const url = "https://engine.voxai.test/webhook/plivo/status";
  const fields = {
    call_uuid: "live-uuid",
    record_url: "https://media.plivo.com/recording.mp3",
    recording_duration: "42",
  };
  const rawBody = new URLSearchParams(fields).toString();
  const nonce = "nonce-1";

  const parsed = plivoAdapter.parseWebhook({
    rawBody,
    headers: {
      "X-Plivo-Signature-V3": plivoV3Signature("POST", url, rawBody, nonce, credentials.authToken),
      "X-Plivo-Signature-V3-Nonce": nonce,
    },
    credentials,
    url,
  });

  assert.ok(parsed.ok, "the snake-case callback verifies and parses");
  assert.deepEqual(parsed.value, {
    type: "recording_ready",
    providerCallId: "live-uuid",
    recordingUrl: "https://media.plivo.com/recording.mp3",
    durationSec: 42,
  });
});

test("plivo: a transfer redirects the caller to the engine's own transfer XML", async (t) => {
  const captured = captureFetch(t);

  const transferred = await plivoAdapter.transferCall({
    providerCallId: "live-uuid",
    to: "+14155550199",
    mode: "warm",
    engineOrigin: "engine.voxai.test",
    credentials,
  });

  assert.ok(transferred.ok);
  assert.deepEqual(JSON.parse(captured[0]?.body ?? ""), {
    legs: "aleg",
    aleg_url: "https://engine.voxai.test/telephony/plivo/transfer?to=%2B14155550199&mode=warm",
    aleg_method: "GET",
  });
});
