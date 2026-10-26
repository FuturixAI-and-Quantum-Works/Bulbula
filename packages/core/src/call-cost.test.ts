import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callUsageSchema, costOfCall, type ProviderRate } from "./call-cost";

const usage = callUsageSchema.parse({
  sttSeconds: 120,
  llmInputTokens: 500_000,
  llmOutputTokens: 10_000,
  ttsCharacters: 2_000,
  telephonySeconds: 150,
  providers: { stt: "sarvam", llm: "sarvam", tts: "sarvam", telephony: "vobiz" },
});

describe("costOfCall", () => {
  it("prices each part in its unit, at the rate for its own provider", () => {
    const rates: ProviderRate[] = [
      { provider: "sarvam", kind: "stt", amount: 0.5 }, // per minute
      { provider: "sarvam", kind: "llm_input", amount: 10 }, // per million
      { provider: "sarvam", kind: "llm_output", amount: 40 },
      { provider: "sarvam", kind: "tts", amount: 1.5 }, // per thousand characters
      { provider: "vobiz", kind: "telephony", amount: 0.6 }, // per minute
    ];
    const cost = costOfCall(usage, rates);

    const byKind = Object.fromEntries(cost.lines.map((line) => [line.kind, line.cost]));
    assert.deepEqual(byKind, { stt: 1, llm_input: 5, llm_output: 0.4, tts: 3, telephony: 1.5 });
    assert.equal(cost.total, 10.9);
    assert.equal(cost.isComplete, true);
  });

  it("leaves a part with no rate unpriced, and says the total is incomplete", () => {
    // A rate for another provider does not apply.
    const cost = costOfCall(usage, [
      { provider: "twilio", kind: "telephony", amount: 1 },
      { provider: "sarvam", kind: "stt", amount: 0.5 },
    ]);

    assert.equal(cost.lines.find((line) => line.kind === "telephony")?.cost, null);
    assert.equal(cost.total, 1);
    assert.equal(cost.isComplete, false);
  });

  it("treats a part the call did not use as complete without a rate", () => {
    const silent = callUsageSchema.parse({ telephonySeconds: 60, providers: { telephony: "vobiz" } });
    const cost = costOfCall(silent, [{ provider: "vobiz", kind: "telephony", amount: 0.6 }]);
    assert.equal(cost.isComplete, true);
    assert.equal(cost.total, 0.6);
  });
});
