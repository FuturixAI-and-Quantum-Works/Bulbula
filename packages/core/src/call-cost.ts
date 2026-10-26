import { z } from "zod";

/**
 * What a call used, and what that cost at the workspace's own rates.
 *
 * The engine measures usage as the call runs: seconds of caller audio sent to the
 * transcriber, tokens in and out of the model, characters sent to the voice, and the
 * call's length on the phone line. It records which provider did each part, since an agent
 * can mix them. Cost is then usage times rate, with the rates the workspace enters for its
 * own provider accounts: a self-hosted platform does not see anyone's bill, and a price we
 * baked in would be wrong for every customer on a different plan.
 */

export const callUsageSchema = z.object({
  /** Caller audio streamed to the transcriber, which is what transcription bills by. */
  sttSeconds: z.number().min(0).default(0),
  llmInputTokens: z.number().int().min(0).default(0),
  llmOutputTokens: z.number().int().min(0).default(0),
  /** Characters sent to the voice, greeting and fixed lines included. */
  ttsCharacters: z.number().int().min(0).default(0),
  /** The call's length on the carrier, which is what the carrier bills by. */
  telephonySeconds: z.number().min(0).default(0),
  /** Which provider did each part, by provider id. */
  providers: z
    .object({
      stt: z.string(),
      llm: z.string(),
      tts: z.string(),
      telephony: z.string(),
    })
    .partial()
    .default({}),
});

export type CallUsage = z.infer<typeof callUsageSchema>;

/** What a rate is per. Fixed per kind, so a rate means the same thing everywhere. */
export const rateKinds = ["stt", "llm_input", "llm_output", "tts", "telephony"] as const;
export type RateKind = (typeof rateKinds)[number];

export const rateKindUnits = {
  stt: "per minute of audio",
  llm_input: "per million input tokens",
  llm_output: "per million output tokens",
  tts: "per 1,000 characters",
  telephony: "per minute of call",
} as const satisfies Record<RateKind, string>;

export const providerRateSchema = z.object({
  provider: z.string().min(1).max(60),
  kind: z.enum(rateKinds),
  /** In the workspace's currency, per the kind's unit. */
  amount: z.number().min(0).max(1_000_000),
});

export type ProviderRate = z.infer<typeof providerRateSchema>;

/** One part of a call's cost. Null where no rate is set for that provider. */
export type CostLine = {
  readonly kind: RateKind;
  readonly provider: string | undefined;
  /** In the kind's unit: minutes, million tokens, or thousand characters. */
  readonly quantity: number;
  readonly cost: number | null;
};

export type CallCost = {
  readonly lines: readonly CostLine[];
  /** The sum of the lines that have a rate. */
  readonly total: number;
  /** Whether every part with any usage had a rate, so `total` is the whole cost. */
  readonly isComplete: boolean;
};

/** How many of a kind's units the usage amounts to. */
function quantityOf(kind: RateKind, usage: CallUsage): number {
  switch (kind) {
    case "stt":
      return usage.sttSeconds / 60;
    case "llm_input":
      return usage.llmInputTokens / 1_000_000;
    case "llm_output":
      return usage.llmOutputTokens / 1_000_000;
    case "tts":
      return usage.ttsCharacters / 1_000;
    case "telephony":
      return usage.telephonySeconds / 60;
  }
}

/** Which provider a kind of usage belongs to. */
function providerOf(kind: RateKind, usage: CallUsage): string | undefined {
  switch (kind) {
    case "stt":
      return usage.providers.stt;
    case "llm_input":
    case "llm_output":
      return usage.providers.llm;
    case "tts":
      return usage.providers.tts;
    case "telephony":
      return usage.providers.telephony;
  }
}

/**
 * A call's cost at the given rates, part by part.
 *
 * A part with no rate is shown with its usage and no cost rather than counted as free, and
 * `isComplete` says whether the total covers everything, so a partial figure is never
 * presented as the whole bill.
 */
export function costOfCall(usage: CallUsage, rates: readonly ProviderRate[]): CallCost {
  const lines = rateKinds.map((kind): CostLine => {
    const provider = providerOf(kind, usage);
    const quantity = quantityOf(kind, usage);
    const rate = rates.find((candidate) => candidate.kind === kind && candidate.provider === provider);
    return { kind, provider, quantity, cost: rate === undefined ? null : rate.amount * quantity };
  });
  const total = lines.reduce((sum, line) => sum + (line.cost ?? 0), 0);
  const isComplete = lines.every((line) => line.quantity === 0 || line.cost !== null);
  return { lines, total, isComplete };
}
