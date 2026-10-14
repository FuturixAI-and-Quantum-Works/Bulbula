import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { telephonyFor } from "@voxai/providers";
import { mapProviderStatus } from "./call.js";

/**
 * What the Telnyx adapter emits, fed to the engine's status table.
 *
 * The two sides each passed their own tests while every Telnyx status mapped to `null`: the
 * adapter passed `call.hangup` through raw and the table had no key for it. This test runs
 * signed events through the real adapter so the seam between them is what is checked.
 */

const telnyxKeys = generateKeyPairSync("ed25519");

const credentials = {
  apiKey: "KEY_test",
  connectionId: "1234567890",
  // The raw 32-byte public key, base64, the format the Telnyx portal shows.
  publicKey: telnyxKeys.publicKey
    .export({ format: "der", type: "spki" })
    .subarray(12)
    .toString("base64"),
};

const telnyx = telephonyFor("telnyx");

/** The engine's status for one signed Telnyx event, as the adapter reports it. */
function engineStatusFor(data: { event_type: string; payload: Readonly<Record<string, string>> }) {
  assert.ok(telnyx !== undefined, "the Telnyx adapter is registered");
  const body = JSON.stringify({ data });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign(
    null,
    Buffer.from(`${timestamp}|${body}`, "utf8"),
    telnyxKeys.privateKey,
  ).toString("base64");
  const result = telnyx.parseWebhook({
    rawBody: body,
    headers: { "telnyx-signature-ed25519": signature, "telnyx-timestamp": timestamp },
    credentials,
    url: "https://engine.voxai.test/webhook/telnyx/status",
  });
  assert.ok(result.ok && result.value.type === "status");
  return mapProviderStatus(result.value.providerStatus);
}

test("a Telnyx call.answered maps to in_progress", () => {
  assert.equal(
    engineStatusFor({ event_type: "call.answered", payload: { call_control_id: "v3:call" } }),
    "in_progress",
  );
});

test("a Telnyx call.hangup maps to the outcome its cause names", () => {
  const cases = [
    ["normal_clearing", "completed"],
    ["user_busy", "busy"],
    ["timeout", "no_answer"],
    ["call_rejected", "rejected"],
    ["originator_cancel", "canceled"],
  ] as const;
  for (const [cause, expected] of cases) {
    assert.equal(
      engineStatusFor({
        event_type: "call.hangup",
        payload: { call_control_id: "v3:call", hangup_cause: cause },
      }),
      expected,
      cause,
    );
  }
});

test("a Telnyx call.hangup with no cause maps to completed", () => {
  assert.equal(
    engineStatusFor({ event_type: "call.hangup", payload: { call_control_id: "v3:call" } }),
    "completed",
  );
});

test("a Telnyx outgoing call.initiated and other events are still ignored", () => {
  assert.equal(
    engineStatusFor({
      event_type: "call.initiated",
      payload: { call_control_id: "v3:call", direction: "outgoing" },
    }),
    null,
  );
  assert.equal(
    engineStatusFor({ event_type: "call.bridged", payload: { call_control_id: "v3:call" } }),
    null,
  );
});
