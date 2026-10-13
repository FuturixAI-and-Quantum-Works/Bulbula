import type { RunnableLlmProviderId } from "@voxai/core";
import type { LlmAdapter } from "../types";
import { anthropicLlmAdapter } from "./anthropic";
import { geminiLlmAdapter } from "./gemini";
import { openAiLlmAdapter } from "./openai";

/**
 * The language-model adapters, by provider id.
 *
 * A partial map over the registry's LLM providers, for the same reason as the STT
 * one: a provider without a working adapter is absent rather than stubbed, so a
 * caller learns it is unsupported instead of discovering it mid-call.
 *
 * The OpenAI-compatible providers — Groq, OpenRouter, DeepSeek, Azure, and `custom`
 * — are absent for now even though `streamChatCompletions` would serve them almost
 * unchanged. Each still needs its own base URL, auth header, and model-name
 * handling (Azure routes by deployment name, not model), and shipping them
 * untested would mean four providers that look implemented and are not.
 *
 * Keyed by exactly the catalogue's runnable ids: an adapter for a provider marked
 * not runnable, or a runnable provider with no adapter, fails the typecheck.
 */
export const llmAdapters = {
  openai: openAiLlmAdapter,
  anthropic: anthropicLlmAdapter,
  google: geminiLlmAdapter,
} satisfies Readonly<Record<RunnableLlmProviderId, LlmAdapter>>;

export type ImplementedLlmProviderId = keyof typeof llmAdapters;

/** Looks up a language model, or undefined when the provider has no adapter. */
export function llmFor(providerId: string): LlmAdapter | undefined {
  if (!Object.hasOwn(llmAdapters, providerId)) return undefined;
  // SAFETY: the guard above established that `providerId` is one of this map's own
  // keys, which is exactly what `ImplementedLlmProviderId` enumerates. The
  // assertion narrows the index type; it does not assume a value is present.
  return llmAdapters[providerId as ImplementedLlmProviderId];
}
