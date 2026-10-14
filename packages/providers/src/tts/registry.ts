import type { RunnableTtsProviderId } from "@voxai/core";
import type { SynthesizerAdapter } from "../types";
import { azureSynthesizerAdapter } from "./azure";
import { cartesiaSynthesizerAdapter } from "./cartesia";
import { deepgramSynthesizerAdapter } from "./deepgram";
import { elevenLabsSynthesizerAdapter } from "./elevenlabs";
import { googleSynthesizerAdapter } from "./google";
import { openAiSynthesizerAdapter } from "./openai";
import { sarvamSynthesizerAdapter } from "./sarvam";
import { smallestSynthesizerAdapter } from "./smallest";

/**
 * The synthesizer adapters, by provider id.
 *
 * A partial map over the registry's TTS providers, for the same reason as the other
 * two: a provider without a working adapter is absent rather than stubbed.
 *
 * ElevenLabs, Cartesia and Deepgram Aura emit telephony audio directly. OpenAI is present
 * but resamples from 24kHz, which costs a little quality and adds no meaningful
 * latency — see the note at the top of `openai.ts` for the latency cost that does
 * matter, which is its lack of a streaming input.
 *
 * Keyed by exactly the catalogue's runnable ids, so the `runnable` flag and this map
 * cannot disagree without failing the typecheck.
 */
export const synthesizerAdapters = {
  elevenlabs: elevenLabsSynthesizerAdapter,
  cartesia: cartesiaSynthesizerAdapter,
  openai: openAiSynthesizerAdapter,
  deepgram: deepgramSynthesizerAdapter,
  "azure-speech": azureSynthesizerAdapter,
  sarvam: sarvamSynthesizerAdapter,
  smallest: smallestSynthesizerAdapter,
  google: googleSynthesizerAdapter,
} satisfies Readonly<Record<RunnableTtsProviderId, SynthesizerAdapter>>;

export type ImplementedTtsProviderId = keyof typeof synthesizerAdapters;

/** Looks up a synthesizer, or undefined when the provider has no adapter. */
export function synthesizerFor(providerId: string): SynthesizerAdapter | undefined {
  if (!Object.hasOwn(synthesizerAdapters, providerId)) return undefined;
  // SAFETY: the guard above established that `providerId` is one of this map's own
  // keys, which is exactly what `ImplementedTtsProviderId` enumerates. The
  // assertion narrows the index type; it does not assume a value is present.
  return synthesizerAdapters[providerId as ImplementedTtsProviderId];
}
