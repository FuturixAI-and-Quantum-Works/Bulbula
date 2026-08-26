import { appError, err, ok, type Result } from "@voxai/core";
import { getCredential } from "@voxai/db";
import { providerFetchJson, requireCredential } from "@voxai/providers";
import { z } from "zod";

/**
 * Embeddings for knowledge base ingestion.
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
 * ## Credentials
 *
 * Read through `getCredential`, which `packages/db/src/index.ts` names as the only
 * sanctioned path to a provider secret. Querying `providerCredential` directly returns
 * ciphertext and no way to read it, which is the intended dead end — so this never
 * does that, and the decrypted value never leaves this module's scope or enters a log.
 */

/**
 * The model the knowledge base schema is built around.
 *
 * `knowledgeChunk.embedding` is a fixed 1536-dimension pgvector column, and that
 * table's comment is explicit that a model of a different width needs a second table
 * rather than a wider column. So the dimension is not a parameter here: a mismatch is
 * a schema change, not a configuration option.
 */
export const EMBEDDING_DIMENSIONS = 1536;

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
      prompt_tokens: z.number().int().min(0),
      total_tokens: z.number().int().min(0),
    })
    .optional(),
});

export type EmbeddingResult = {
  /** One vector per input, in input order. */
  readonly vectors: readonly (readonly number[])[];
  /** Tokens billed, where the provider reported them. For the usage ledger. */
  readonly totalTokens: number;
};

export type EmbeddingClient = {
  readonly embed: (texts: readonly string[]) => Promise<Result<EmbeddingResult>>;
};

/**
 * Builds a client for one workspace.
 *
 * Workspace-scoped at construction rather than per call, so there is no path where a
 * caller embeds one tenant's documents with another tenant's key. The credential is
 * fetched lazily and cached for the client's lifetime, which is one ingest job.
 */
export function createEmbeddingClient(params: {
  readonly workspaceId: string;
  readonly model: string;
  /** Injected for tests, which must never reach a real provider. */
  readonly embedImpl?: (texts: readonly string[]) => Promise<Result<EmbeddingResult>>;
}): EmbeddingClient {
  if (params.embedImpl !== undefined) {
    return { embed: params.embedImpl };
  }

  let apiKey: string | undefined;

  const resolveKey = async (): Promise<Result<string>> => {
    if (apiKey !== undefined) return ok(apiKey);

    const credential = await getCredential({
      workspaceId: params.workspaceId,
      provider: "openai",
    });
    if (!credential.ok) return credential;

    const field = requireCredential(credential.value, "openai", "apiKey");
    if (!field.ok) return field;

    apiKey = field.value;
    return ok(apiKey);
  };

  return {
    async embed(texts: readonly string[]): Promise<Result<EmbeddingResult>> {
      if (texts.length === 0) return ok({ vectors: [], totalTokens: 0 });

      const key = await resolveKey();
      if (!key.ok) return key;

      const vectors: (readonly number[])[] = [];
      let totalTokens = 0;

      for (let start = 0; start < texts.length; start += BATCH_SIZE) {
        const batch = texts.slice(start, start + BATCH_SIZE);

        // Sequential by design. Firing every batch of a long document at once is the
        // fastest way to a 429, and the retry that follows costs more than the
        // serialisation saved.
        const response = await providerFetchJson<unknown>({
          url: "https://api.openai.com/v1/embeddings",
          method: "POST",
          headers: {
            // The one place the key is used. It goes into a header and nowhere else —
            // never into an error's `details`, which `AppError` documents as logged.
            authorization: `Bearer ${key.value}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ model: params.model, input: batch }),
          providerId: "openai",
          // Longer than the 10s default: a hundred inputs is a real amount of work,
          // and unlike a live call nothing is waiting on the other end of a phone.
          timeoutMs: 60_000,
        });

        if (!response.ok) return response;

        const parsed = embeddingResponseSchema.safeParse(response.value);
        if (!parsed.success) {
          return err(
            appError(
              "provider_error",
              "OpenAI's embeddings response did not match the expected shape.",
              { details: { provider: "openai", model: params.model }, retryable: false },
            ),
          );
        }

        if (parsed.data.data.length !== batch.length) {
          // A short response would otherwise silently drop chunks, leaving a knowledge
          // base that looks ingested and is missing content in the middle.
          return err(
            appError(
              "provider_error",
              `OpenAI returned ${parsed.data.data.length} embeddings for ${batch.length} inputs.`,
              {
                details: {
                  provider: "openai",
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
              appError("provider_error", "OpenAI returned an embedding index out of range.", {
                details: { provider: "openai", index: item.index },
                retryable: false,
              }),
            );
          }
          if (item.embedding.length !== EMBEDDING_DIMENSIONS) {
            // A width mismatch must fail loudly. pgvector would reject the insert
            // anyway, but the error there names a column rather than a model, and the
            // real cause — a configured model whose width does not match the column —
            // would take a while to find.
            return err(
              appError(
                "provider_error",
                `Model ${params.model} returned ${item.embedding.length}-dimension vectors; the knowledge_chunk column is ${EMBEDDING_DIMENSIONS}.`,
                {
                  details: {
                    provider: "openai",
                    model: params.model,
                    dimensions: item.embedding.length,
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
              appError("provider_error", "OpenAI's embeddings response had a missing index.", {
                details: { provider: "openai" },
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
