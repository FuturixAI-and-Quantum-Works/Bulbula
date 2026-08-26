import { MICRO_PER_DOLLAR, type CostBreakdown, type MicroDollars } from "@voxai/core";

/**
 * What a call cost, accumulated from measured usage.
 *
 * ## The honest caveat, first
 *
 * **The rate table below is not authoritative.** Nothing in `@voxai/core` or
 * `@voxai/providers` carries provider pricing — there is no rate registry to read — so
 * these are order-of-magnitude figures for the default provider set, and they will be
 * wrong the moment a provider changes a price. They are here because the alternative is
 * writing zero into `CostBreakdown`, and a call that reports costing nothing is worse than
 * one that reports an approximation: zero looks like a working system.
 *
 * When a real rate source exists, it replaces `defaultRates` and nothing else in this
 * module changes. The usage counters are exact; only the multiplication is an estimate.
 *
 * ## Why usage is counted rather than inferred
 *
 * Each provider bills a different unit — transcription per second of audio, generation per
 * token, speech per character, the carrier per minute — which is exactly why
 * `CostBreakdown` keeps them separate rather than summing. So the counters here mirror the
 * units the providers report, and the conversion to money happens once at the end.
 *
 * Where a provider reports usage we take its number: `LlmUsage` comes off the `done`
 * event, and `SynthesisEvent.done` carries `characterCount` because "that is how every TTS
 * provider bills". Where it does not, the usage is derived from the audio itself, which is
 * why `durationMsForBytes` exists in `@voxai/providers`.
 *
 * ## Micro-dollars, integers, all the way through
 *
 * `call.ts` in `@voxai/core` is explicit: "Never a float. A single call costs fractions of
 * a cent per provider, and summing thousands of IEEE 754 values drifts in a way that turns
 * an invoice into an argument." So every rate is expressed per-unit in micro-dollars and
 * every accumulation rounds to an integer at the point of conversion, not at the end.
 */

/** Raw usage, in the units the providers actually report. */
export type CallUsage = {
  /** Caller audio sent to the transcriber. Providers bill per second of audio. */
  transcribedMs: number;
  /** Prompt tokens, less anything served from cache. */
  promptTokens: number;
  /**
   * Prompt tokens the provider served from its cache, counted separately.
   *
   * `LlmUsage` documents why: "a voice agent resends a long system prompt on every turn,
   * so cache hits are most of the cost difference between a cheap agent and an expensive
   * one." Billing them at the full prompt rate would overstate every multi-turn call.
   */
  cachedPromptTokens: number;
  completionTokens: number;
  /** Characters handed to the synthesizer. */
  synthesizedCharacters: number;
  /** Wall-clock call duration, which is what the carrier and we both bill on. */
  connectedMs: number;
};

export function noUsage(): CallUsage {
  return {
    transcribedMs: 0,
    promptTokens: 0,
    cachedPromptTokens: 0,
    completionTokens: 0,
    synthesizedCharacters: 0,
    connectedMs: 0,
  };
}

/**
 * Per-unit rates in micro-dollars.
 *
 * Named per unit rather than per provider because the rates vary by model within a
 * provider, and a per-provider table would imply a precision this does not have. See the
 * caveat at the top of the file.
 */
export type Rates = {
  /** Transcription, per second of audio. */
  readonly transcriberPerSecond: MicroDollars;
  /** Generation, per 1000 prompt tokens. */
  readonly llmPerThousandPromptTokens: MicroDollars;
  /** Cached prompt tokens, per 1000. Typically a tenth of the uncached rate. */
  readonly llmPerThousandCachedTokens: MicroDollars;
  readonly llmPerThousandCompletionTokens: MicroDollars;
  /** Speech, per 1000 characters. */
  readonly synthesizerPerThousandCharacters: MicroDollars;
  /** The carrier, per minute. */
  readonly telephonyPerMinute: MicroDollars;
  /** Our own fee, per minute. */
  readonly platformPerMinute: MicroDollars;
};

/**
 * Order-of-magnitude rates for the default provider set.
 *
 * Deepgram Nova 3, an OpenAI mini-class model, ElevenLabs Turbo, and a US Twilio number,
 * as of writing. Every figure is a round number on purpose: a table of estimates dressed
 * up with six significant digits invites someone to trust it.
 */
export const defaultRates: Rates = {
  // ~$0.0043/min transcription.
  transcriberPerSecond: 72,
  llmPerThousandPromptTokens: 400,
  llmPerThousandCachedTokens: 100,
  llmPerThousandCompletionTokens: 1_600,
  // TTS dominates most calls' provider cost, which surprises people — the note on
  // `costBreakdownSchema` says so, and this is the number that makes it true.
  synthesizerPerThousandCharacters: 100_000,
  telephonyPerMinute: 14_000,
  platformPerMinute: 30_000,
};

/**
 * Rounds a rate-times-quantity product to whole micro-dollars.
 *
 * Rounded at each conversion rather than after summing, so the stored figure is exactly
 * the sum of its parts — `totalCost` over a `CostBreakdown` must not disagree with the
 * five columns it adds up, or an invoice line and its total differ by a micro-dollar and
 * someone has to explain why.
 */
function micros(quantity: number, ratePerUnit: number): MicroDollars {
  return Math.max(0, Math.round(quantity * ratePerUnit));
}

/** Converts measured usage into the five-way split the call record stores. */
export function costFor(usage: CallUsage, rates: Rates = defaultRates): CostBreakdown {
  const minutes = usage.connectedMs / 60_000;

  return {
    transcriber: micros(usage.transcribedMs / 1_000, rates.transcriberPerSecond),
    llm:
      micros(usage.promptTokens / 1_000, rates.llmPerThousandPromptTokens) +
      micros(usage.cachedPromptTokens / 1_000, rates.llmPerThousandCachedTokens) +
      micros(usage.completionTokens / 1_000, rates.llmPerThousandCompletionTokens),
    synthesizer: micros(
      usage.synthesizedCharacters / 1_000,
      rates.synthesizerPerThousandCharacters,
    ),
    telephony: micros(minutes, rates.telephonyPerMinute),
    platform: micros(minutes, rates.platformPerMinute),
  };
}

/**
 * Folds a provider's reported LLM usage into the running total.
 *
 * `cachedPromptTokens` is subtracted from `promptTokens` rather than added alongside it,
 * because every provider reports the cached count as a *subset* of the prompt total.
 * Counting both at full rate would bill a cache hit twice — once at the prompt rate and
 * once at the cached rate — which is the opposite of the saving it represents.
 */
export function addLlmUsage(
  usage: CallUsage,
  reported: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly cachedPromptTokens?: number;
  },
): void {
  const cached = reported.cachedPromptTokens ?? 0;
  usage.promptTokens += Math.max(0, reported.promptTokens - cached);
  usage.cachedPromptTokens += cached;
  usage.completionTokens += reported.completionTokens;
}

/** Formats a breakdown's total for a log line. */
export function totalDollars(cost: CostBreakdown): number {
  const total =
    cost.transcriber + cost.llm + cost.synthesizer + cost.telephony + cost.platform;
  return total / MICRO_PER_DOLLAR;
}
