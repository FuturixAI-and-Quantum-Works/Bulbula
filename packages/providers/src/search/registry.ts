import type { RunnableSearchProviderId } from "@voxai/core";
import { ownEntry } from "../lookup";
import { exaSearchAdapter } from "./exa";
import type { WebSearchAdapter } from "./types";

/**
 * The web search providers, by id.
 *
 * Keyed by exactly the catalogue's runnable search ids, so a runnable provider with no
 * adapter, or an adapter for one marked not runnable, fails the typecheck.
 */
export const webSearchAdapters = {
  exa: exaSearchAdapter,
} satisfies Readonly<Record<RunnableSearchProviderId, WebSearchAdapter>>;

export function webSearchFor(providerId: string): WebSearchAdapter | undefined {
  return ownEntry(webSearchAdapters, providerId);
}
