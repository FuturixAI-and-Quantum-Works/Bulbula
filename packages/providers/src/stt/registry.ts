import type { RunnableSttProviderId } from "@voxai/core";
import type { TranscriberAdapter } from "../types";
import { assemblyTranscriberAdapter } from "./assembly";
import { azureTranscriberAdapter } from "./azure";
import { deepgramTranscriberAdapter } from "./deepgram";
import { elevenLabsTranscriberAdapter } from "./elevenlabs";
import { geminiTranscriberAdapter } from "./gemini";
import { googleTranscriberAdapter } from "./google";
import { openAiTranscriberAdapter } from "./openai";
import { sarvamTranscriberAdapter } from "./sarvam";
import { smallestTranscriberAdapter } from "./smallest";

/**
 * The transcriber adapters, by provider id.
 *
 * Deliberately a partial map over the registry's STT providers rather than a total
 * one. `@voxai/core`'s registry lists every provider the UI may eventually offer,
 * and this lists the ones that actually work today — a provider with no adapter is
 * absent here rather than present with a stub, so `transcriberFor` returns
 * undefined and the caller can say "not supported yet" instead of failing a live
 * call with an internal error.
 *
 * Keyed by exactly the catalogue's runnable ids, so the `runnable` flag and this map
 * cannot disagree without failing the typecheck.
 */
export const transcriberAdapters = {
  deepgram: deepgramTranscriberAdapter,
  gemini: geminiTranscriberAdapter,
  openai: openAiTranscriberAdapter,
  elevenlabs: elevenLabsTranscriberAdapter,
  assembly: assemblyTranscriberAdapter,
  "azure-speech": azureTranscriberAdapter,
  sarvam: sarvamTranscriberAdapter,
  smallest: smallestTranscriberAdapter,
  google: googleTranscriberAdapter,
} satisfies Readonly<Record<RunnableSttProviderId, TranscriberAdapter>>;

export type ImplementedSttProviderId = keyof typeof transcriberAdapters;

/**
 * Looks up a transcriber.
 *
 * Returns undefined rather than throwing, because the id comes from a stored agent
 * config that may name a provider we have not implemented, and that has to surface
 * as a configuration error rather than a crash.
 */
export function transcriberFor(providerId: string): TranscriberAdapter | undefined {
  if (!Object.hasOwn(transcriberAdapters, providerId)) return undefined;
  // SAFETY: the guard above established that `providerId` is one of this map's own
  // keys, which is exactly what `ImplementedSttProviderId` enumerates. The
  // assertion narrows the index type; it does not assume a value is present.
  return transcriberAdapters[providerId as ImplementedSttProviderId];
}
