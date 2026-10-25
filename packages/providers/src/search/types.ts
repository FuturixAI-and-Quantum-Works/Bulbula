import type { Result } from "@voxai/core";
import type { Credentials } from "../types";

/**
 * A web search an agent runs mid-call.
 *
 * Results are short on purpose: the model reads all of them before it can say anything,
 * so every character is latency the caller hears.
 */

export type WebSearchResult = {
  readonly title: string;
  readonly url: string;
  /** The part of the page that matched, a few sentences at most. */
  readonly snippet: string;
  readonly publishedDate?: string;
};

export type WebSearchAdapter = {
  readonly providerId: string;
  readonly search: (params: {
    readonly credentials: Credentials;
    readonly query: string;
    readonly maxResults: number;
    readonly timeoutMs: number;
    readonly signal: AbortSignal | undefined;
  }) => Promise<Result<readonly WebSearchResult[]>>;
};
