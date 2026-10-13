import {
  appError,
  embeddingsEndpoint,
  err,
  ok,
  type EmbeddingConfig,
  type Result,
} from "@voxai/core";
import { getCredential, type CredentialFields } from "@voxai/db";
import { providerFetchJson, requireCredential } from "@voxai/providers";
import { z } from "zod";

/**
 * Embeddings for knowledge base ingestion, against any OpenAI-compatible endpoint.
 *
 * ## Why this is here rather than in `packages/providers`
 *
 * `packages/providers` covers the four provider kinds a live call touches — STT, LLM,
 * TTS, telephony — and its `types.ts` explains why each interface is streaming and
 * event-based. Embedding is none of those things: it is a batch, one-shot, request/
 * response operation used only by this service, during ingestion, with no call in
 * progress. Adding a fifth adapter kind to that package for one consumer would widen
 * a contract that is deliberately narrow.
 *
 * What it *does* reuse is that package's HTTP plumbing, so the three mistakes
 * `providerFetch` was extracted to prevent are not remade here: no unbounded request,
 * no provider body echoed into a log, and a 401 mapped to `credential_missing` rather
 * than a generic failure.
 *
 * ## Which endpoint
 *
 * The knowledge base's `EmbeddingConfig` names the base URL, model, width, and which
 * stored credential to use. OpenAI, Ollama, vLLM, LM Studio, Hugging Face TEI, and
 * LiteLLM all accept the same `POST {baseUrl}/embeddings` with `{ model, input }`, so
 * one client serves them. The `dimensions` request field is not sent: OpenAI's
 * `text-embedding-3-*` models accept it, but other servers ignore or reject it, and
 * the configured width is checked against every response instead.
 *
 * ## Credentials
 *
 * Read through `getCredential`, which `packages/db/src/index.ts` names as the only
 * sanctioned path to a provider secret. Querying `providerCredential` directly returns
 * ciphertext and no way to read it, which is the intended dead end — so this never
 * does that, and the decrypted value never leaves this module's scope or enters a log.
 * A config with no credential provider sends no `Authorization` header at all, which
 * is what a local server expects.
 */

/**
 * How many chunks go in one request.
 *
 * OpenAI accepts up to 2048 inputs, but a large batch is worse here for a reason that
 * is not about the limit: a single failure loses the whole batch, and ingestion of a
 * long document then retries work that already succeeded. A hundred keeps a retry
 * cheap while still amortising the round trip.
 */
const BATCH_SIZE = 100;

/**
 * The embeddings response, parsed rather than trusted.
 *
 * `index` is read and used rather than assumed to match request order. The API
 * documents that it returns them in order, and relying on that would work — until it
 * did not, and the failure would be chunks silently paired with the wrong vectors.
 * That is undetectable by any test short of a retrieval quality check, so the index
 * is honoured.
 */
const embeddingResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().min(0),
      embedding: z.array(z.number()),
    }),
  ),
  usage: z
    .object({
      prompt_tokens: z.number().int().min(0).optional(),
      total_tokens: z.number().int().min(0),
    })
    .optional(),
});

export type EmbeddingResult = {
  /**
   * One vector per input, in input order, each exactly `config.dimensions` wide. Not
   * yet padded to the column's width: `toStorageVector` does that at write time.
   */
  readonly vectors: readonly (readonly number[])[];
  /** Tokens consumed, where the provider reported them. */
  readonly totalTokens: number;
};

export type EmbeddingClient = {
  readonly embed: (texts: readonly string[]) => Promise<Result<EmbeddingResult>>;
};

/**
 * Names the endpoint in errors by host, never by full URL.
 *
 * A base URL can carry a token in its query string or userinfo, and `AppError`'s
 * `details` and message are logged and shown to the user.
 */
function endpointLabel(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "the embedding endpoint";
  }
}

/**
 * Builds a client for one workspace and one knowledge base's settings.
 *
 * Workspace-scoped at construction rather than per call, so there is no path where a
 * caller embeds one tenant's documents with another tenant's key. The credential is
 * fetched lazily and cached for the client's lifetime, which is one ingest job.
 */
export function createEmbeddingClient(params: {
  readonly workspaceId: string;
  readonly config: EmbeddingConfig;
  /** Injected for tests, which must never reach the database. */
  readonly credentialFor?: (params: {
    readonly workspaceId: string;
    readonly provider: string;
  }) => Promise<Result<CredentialFields>>;
}): EmbeddingClient {
  const { config } = params;
  const credentialFor = params.credentialFor ?? getCredential;
  const label = endpointLabel(config.baseUrl);
  const url = embeddingsEndpoint(config.baseUrl);

  /** `undefined` until resolved; `null` once resolved to "send no key". */
  let apiKey: string | null | undefined;

  const resolveKey = async (): Promise<Result<string | null>> => {
    if (apiKey !== undefined) return ok(apiKey);

    const provider = config.credentialProvider;
    if (provider === null) {
      apiKey = null;
      return ok(null);
    }

    const credential = await credentialFor({ workspaceId: params.workspaceId, provider });
    if (!credential.ok) return credential;

    const field = requireCredential(credential.value, provider, "apiKey");
    if (!field.ok) return field;

    apiKey = field.value;
    return ok(apiKey);
  };

  return {
    async embed(texts: readonly string[]): Promise<Result<EmbeddingResult>> {
      if (texts.length === 0) return ok({ vectors: [], totalTokens: 0 });

      const key = await resolveKey();
      if (!key.ok) return key;

      const headers =
        key.value === null
          ? { "content-type": "application/json" }
          : {
              "content-type": "application/json",
              // The one place the key is used. It goes into a header and nowhere else —
              // never into an error's `details`, which `AppError` documents as logged.
              authorization: `Bearer ${key.value}`,
            };

      const vectors: (readonly number[])[] = [];
      let totalTokens = 0;

      for (let start = 0; start < texts.length; start += BATCH_SIZE) {
        const batch = texts.slice(start, start + BATCH_SIZE);

        // Sequential by design. Firing every batch of a long document at once is the
        // fastest way to a 429, and the retry that follows costs more than the
        // serialisation saved.
        const response = await providerFetchJson<unknown>({
          url,
          method: "POST",
          headers,
          body: JSON.stringify({ model: config.model, input: batch }),
          providerId: label,
          // Longer than the 10s default: a hundred inputs is a real amount of work,
          // more so on a self-hosted model, and unlike a live call nothing is waiting
          // on the other end of a phone.
          timeoutMs: 60_000,
        });

        if (!response.ok) return response;

        const parsed = embeddingResponseSchema.safeParse(response.value);
        if (!parsed.success) {
          return err(
            appError(
              "provider_error",
              `${label} returned an embeddings response that is not in the OpenAI format.`,
              { details: { provider: label, model: config.model }, retryable: false },
            ),
          );
        }

        if (parsed.data.data.length !== batch.length) {
          // A short response would otherwise silently drop chunks, leaving a knowledge
          // base that looks ingested and is missing content in the middle.
          return err(
            appError(
              "provider_error",
              `${label} returned ${parsed.data.data.length} embeddings for ${batch.length} inputs.`,
              {
                details: {
                  provider: label,
                  expected: batch.length,
                  received: parsed.data.data.length,
                },
                retryable: true,
              },
            ),
          );
        }

        // Placed by the provider's own index rather than by arrival order. Sized up
        // front and filled by index, so a response that omits or repeats an index
        // leaves a detectable hole rather than a silently shorter list.
        const ordered: (readonly number[] | undefined)[] = Array.from({ length: batch.length });
        for (const item of parsed.data.data) {
          if (item.index >= batch.length) {
            return err(
              appError("provider_error", `${label} returned an embedding index out of range.`, {
                details: { provider: label, index: item.index },
                retryable: false,
              }),
            );
          }
          if (item.embedding.length !== config.dimensions) {
            // A width mismatch must fail loudly, and before anything is written. A
            // narrower vector would otherwise be padded and stored, and sit in the
            // base beside vectors it cannot be compared with.
            return err(
              appError(
                "provider_error",
                `Model ${config.model} returned ${item.embedding.length}-dimension vectors, but this knowledge base is set to ${config.dimensions}. Change the dimensions in its settings to match the model.`,
                {
                  details: {
                    provider: label,
                    model: config.model,
                    expected: config.dimensions,
                    received: item.embedding.length,
                  },
                  retryable: false,
                },
              ),
            );
          }
          ordered[item.index] = item.embedding;
        }

        for (const vector of ordered) {
          if (vector === undefined) {
            // A gap means the response's indices did not cover the batch, which the
            // length check above cannot catch on its own (two items could share an
            // index).
            return err(
              appError("provider_error", `${label}'s embeddings response had a missing index.`, {
                details: { provider: label },
                retryable: true,
              }),
            );
          }
          vectors.push(vector);
        }

        totalTokens += parsed.data.usage?.total_tokens ?? 0;
      }

      return ok({ vectors, totalTokens });
    },
  };
}
