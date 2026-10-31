import { z } from "zod";

/**
 * What a call used.
 *
 * The engine measures usage as the call runs: seconds of caller audio sent to the
 * transcriber, tokens in and out of the model, characters sent to the voice, and the
 * call's length on the phone line. It records which provider did each part, since an agent
 * can mix them. The dashboard shows these quantities and never prices them.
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

/**
 * What a stored rate is per. Kept because `provider_rate.kind` in `@voxai/db` is typed by
 * it; nothing reads the rates.
 */
export const rateKinds = ["stt", "llm_input", "llm_output", "tts", "telephony"] as const;
export type RateKind = (typeof rateKinds)[number];

export const rateKindUnits = {
  stt: "per minute of audio",
  llm_input: "per million input tokens",
  llm_output: "per million output tokens",
  tts: "per 1,000 characters",
  telephony: "per minute of call",
} as const satisfies Record<RateKind, string>;
