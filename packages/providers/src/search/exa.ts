import { err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetchJson, requireCredential, type ProviderRequest } from "../http";
import { probeRequest, type CredentialProbe } from "../probe";
import { schemaError } from "../sse";
import type { WebSearchAdapter, WebSearchResult } from "./types";

/**
 * Exa web search, for an agent looking something up mid-call.
 *
 * Checked against https://exa.ai/docs/reference/search on 2026-10-24. One `POST /search`
 * returns the results and their highlights together, so a search is a single round trip.
 *
 * `lite` is the type Exa documents for "real-time and interactive experiences", and
 * highlights rather than full text keep the result short: the model reads every
 * character of it before it can say anything, so a page of text is seconds of silence.
 */

const PROVIDER_ID = "exa";
const SEARCH_URL = "https://api.exa.ai/search";

/** Characters of highlight per result. Enough for a fact, short enough to read quickly. */
const HIGHLIGHT_CHARACTERS = 500;

const responseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string().nullish(),
      url: z.string(),
      publishedDate: z.string().nullish(),
      highlights: z.array(z.string()).nullish(),
      text: z.string().nullish(),
    }),
  ),
});

type ResultDraft = { -readonly [Key in keyof WebSearchResult]: WebSearchResult[Key] };

/** Mutable so `signal` can be left genuinely absent, as `exactOptionalPropertyTypes` needs. */
type RequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

export const exaSearchAdapter: WebSearchAdapter = {
  providerId: PROVIDER_ID,

  async search(params): Promise<Result<readonly WebSearchResult[]>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;

    const request: RequestDraft = {
      url: SEARCH_URL,
      method: "POST",
      headers: { "x-api-key": apiKey.value, "content-type": "application/json" },
      body: JSON.stringify({
        query: params.query,
        type: "lite",
        numResults: params.maxResults,
        contents: { highlights: { maxCharacters: HIGHLIGHT_CHARACTERS } },
      }),
      timeoutMs: params.timeoutMs,
      providerId: PROVIDER_ID,
    };
    if (params.signal !== undefined) request.signal = params.signal;

    const response = await providerFetchJson<unknown>(request);
    if (!response.ok) return response;

    const parsed = responseSchema.safeParse(response.value);
    if (!parsed.success) return err(schemaError(PROVIDER_ID, "search", parsed.error));

    return ok(
      parsed.data.results.map((result) => {
        const snippet = (result.highlights ?? []).join(" … ") || (result.text ?? "");
        const entry: ResultDraft = {
          title: result.title ?? result.url,
          url: result.url,
          snippet: snippet.slice(0, HIGHLIGHT_CHARACTERS),
        };
        if (result.publishedDate !== undefined && result.publishedDate !== null) {
          entry.publishedDate = result.publishedDate;
        }
        return entry;
      }),
    );
  },
};

/**
 * Exa has no free account or key endpoint, so the check is the cheapest search there is:
 * one result, no contents.
 */
export const exaCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return probeRequest({
    url: SEARCH_URL,
    method: "POST",
    headers: { "x-api-key": apiKey.value, "content-type": "application/json" },
    body: JSON.stringify({ query: "Bulbula", type: "lite", numResults: 1 }),
    providerId: PROVIDER_ID,
    signal,
  });
};
