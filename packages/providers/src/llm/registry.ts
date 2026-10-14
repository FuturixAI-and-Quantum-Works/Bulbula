import type { RunnableLlmProviderId } from "@voxai/core";
import type { LlmAdapter } from "../types";
import { anthropicLlmAdapter } from "./anthropic";
import { geminiLlmAdapter } from "./gemini";
import { chatCompletionsAdapter } from "./openai";
import { openAiCompatibleProviders as compatible } from "./openai-compatible";

/**
 * The language-model adapters, by provider id.
 *
 * Anthropic and Gemini have their own wire formats. Everything else speaks OpenAI's
 * Chat Completions and differs only by the spec in `./openai-compatible.ts`.
 *
 * Keyed by exactly the catalogue's runnable ids: an adapter for a provider marked
 * not runnable, or a runnable provider with no adapter, fails the typecheck.
 */
export const llmAdapters = {
  anthropic: anthropicLlmAdapter,
  google: geminiLlmAdapter,
  openai: chatCompletionsAdapter(compatible.openai),
  groq: chatCompletionsAdapter(compatible.groq),
  openrouter: chatCompletionsAdapter(compatible.openrouter),
  deepseek: chatCompletionsAdapter(compatible.deepseek),
  together: chatCompletionsAdapter(compatible.together),
  fireworks: chatCompletionsAdapter(compatible.fireworks),
  cerebras: chatCompletionsAdapter(compatible.cerebras),
  xai: chatCompletionsAdapter(compatible.xai),
  mistral: chatCompletionsAdapter(compatible.mistral),
  sarvam: chatCompletionsAdapter(compatible.sarvam),
  "azure-openai": chatCompletionsAdapter(compatible["azure-openai"]),
  custom: chatCompletionsAdapter(compatible.custom),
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
