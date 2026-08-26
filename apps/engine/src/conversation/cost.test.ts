import assert from "node:assert/strict";
import { test } from "node:test";
import { totalCost } from "@voxai/core";
import { addLlmUsage, costFor, defaultRates, noUsage, type Rates } from "./cost.js";

/**
 * Round rates, so the arithmetic under test is legible rather than obscured by the estimate.
 * The real table is order-of-magnitude anyway — see the caveat at the top of `cost.ts`.
 */
const rates: Rates = {
  transcriberPerSecond: 100,
  llmPerThousandPromptTokens: 1_000,
  llmPerThousandCachedTokens: 100,
  llmPerThousandCompletionTokens: 4_000,
  synthesizerPerThousandCharacters: 100_000,
  telephonyPerMinute: 14_000,
  platformPerMinute: 30_000,
};

test("every cost component is an exact integer", () => {
  // "Never a float. A single call costs fractions of a cent per provider, and summing
  // thousands of IEEE 754 values drifts in a way that turns an invoice into an argument."
  const usage = noUsage();
  // Deliberately awkward quantities: each of these divides into a fraction of a micro-dollar
  // before rounding.
  usage.transcribedMs = 41_667;
  usage.promptTokens = 1_333;
  usage.completionTokens = 271;
  usage.synthesizedCharacters = 617;
  usage.connectedMs = 43_211;

  const cost = costFor(usage, rates);

  for (const [component, value] of Object.entries(cost)) {
    assert.equal(Number.isInteger(value), true, `${component} must be an integer, got ${value}`);
    assert.equal(value >= 0, true, `${component} must not be negative`);
  }
});

test("the five components sum to the total with no drift", () => {
  const usage = noUsage();
  usage.transcribedMs = 41_667;
  usage.promptTokens = 1_333;
  usage.completionTokens = 271;
  usage.synthesizedCharacters = 617;
  usage.connectedMs = 43_211;

  const cost = costFor(usage, rates);

  // Rounded at each conversion rather than after summing, so an invoice line and its total
  // cannot disagree by a micro-dollar that someone then has to explain.
  assert.equal(
    totalCost(cost),
    cost.transcriber + cost.llm + cost.synthesizer + cost.telephony + cost.platform,
  );
});

test("a call with no usage costs nothing", () => {
  const cost = costFor(noUsage(), rates);
  assert.deepEqual(cost, { transcriber: 0, llm: 0, synthesizer: 0, telephony: 0, platform: 0 });
});

test("cached prompt tokens are billed once, at the cached rate", () => {
  // Every provider reports the cached count as a *subset* of the prompt total. Counting both
  // at full rate would bill a cache hit twice — the opposite of the saving it represents.
  const usage = noUsage();
  addLlmUsage(usage, { promptTokens: 1_000, completionTokens: 0, cachedPromptTokens: 800 });

  assert.equal(usage.promptTokens, 200);
  assert.equal(usage.cachedPromptTokens, 800);

  const cost = costFor(usage, rates);
  // 200 uncached at 1000/1k plus 800 cached at 100/1k.
  assert.equal(cost.llm, 200 + 80);
});

test("a cache hit is cheaper than the same call without one", () => {
  // The saving is most of the cost difference between a cheap agent and an expensive one,
  // which is why `LlmUsage` reports it separately at all.
  const cached = noUsage();
  addLlmUsage(cached, { promptTokens: 4_000, completionTokens: 100, cachedPromptTokens: 3_600 });

  const uncached = noUsage();
  addLlmUsage(uncached, { promptTokens: 4_000, completionTokens: 100 });

  assert.equal(costFor(cached, rates).llm < costFor(uncached, rates).llm, true);
});

test("usage with no cache report is billed entirely as uncached", () => {
  const usage = noUsage();
  addLlmUsage(usage, { promptTokens: 1_000, completionTokens: 500 });

  assert.equal(usage.promptTokens, 1_000);
  assert.equal(usage.cachedPromptTokens, 0);
  assert.equal(costFor(usage, rates).llm, 1_000 + 2_000);
});

test("a provider reporting more cached than prompt tokens cannot go negative", () => {
  // Should not happen, and a negative token count would produce a negative cost that fails
  // `microDollarsSchema`'s min(0) and loses the whole cost record.
  const usage = noUsage();
  addLlmUsage(usage, { promptTokens: 100, completionTokens: 0, cachedPromptTokens: 400 });

  assert.equal(usage.promptTokens, 0);
  assert.equal(costFor(usage, rates).llm >= 0, true);
});

test("usage accumulates across turns", () => {
  const usage = noUsage();
  addLlmUsage(usage, { promptTokens: 500, completionTokens: 50 });
  addLlmUsage(usage, { promptTokens: 700, completionTokens: 80, cachedPromptTokens: 400 });

  assert.equal(usage.promptTokens, 500 + 300);
  assert.equal(usage.cachedPromptTokens, 400);
  assert.equal(usage.completionTokens, 130);
});

test("per-minute charges are prorated rather than rounded up to a minute", () => {
  const usage = noUsage();
  usage.connectedMs = 30_000;

  const cost = costFor(usage, rates);
  // Half a minute. Rounding up to a whole minute would overcharge every short call, which is
  // most of a campaign's calls.
  assert.equal(cost.telephony, 7_000);
  assert.equal(cost.platform, 15_000);
});

test("transcription is charged per second of audio", () => {
  const usage = noUsage();
  usage.transcribedMs = 90_000;
  assert.equal(costFor(usage, rates).transcriber, 9_000);
});

test("synthesis is charged per character", () => {
  const usage = noUsage();
  usage.synthesizedCharacters = 500;
  assert.equal(costFor(usage, rates).synthesizer, 50_000);
});

test("synthesis dominates a typical call's provider cost", () => {
  // The note on `costBreakdownSchema` says the split exists because "a user debugging an
  // expensive agent needs to see which one dominates. Usually it is speech synthesis, which
  // surprises people." This asserts the default rates actually reflect that.
  const usage = noUsage();
  // A three-minute call: the caller talks for a third of it, the agent says ~1200 characters.
  usage.connectedMs = 180_000;
  usage.transcribedMs = 60_000;
  usage.promptTokens = 12_000;
  usage.completionTokens = 900;
  usage.synthesizedCharacters = 1_200;

  const cost = costFor(usage, defaultRates);

  assert.equal(cost.synthesizer > cost.transcriber, true);
  assert.equal(cost.synthesizer > cost.llm, true);
});

test("the default rates produce a plausible per-minute cost", () => {
  // A sanity bound rather than a precise assertion, since the table is an estimate. A one
  // minute call costing under a cent or over a dollar would mean a units error — a factor of
  // 1000 in the wrong place, which is the mistake micro-dollars invite.
  const usage = noUsage();
  usage.connectedMs = 60_000;
  usage.transcribedMs = 20_000;
  usage.promptTokens = 4_000;
  usage.completionTokens = 300;
  usage.synthesizedCharacters = 400;

  const total = totalCost(costFor(usage, defaultRates));
  assert.equal(total > 10_000, true, `expected over $0.01 per minute, got ${total} micros`);
  assert.equal(total < 1_000_000, true, `expected under $1.00 per minute, got ${total} micros`);
});
