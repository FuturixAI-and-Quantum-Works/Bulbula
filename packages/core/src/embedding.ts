import { z } from "zod";
import { appError, err, ok, type Result } from "./result";

/**
 * How a knowledge base turns text into vectors.
 *
 * ## Per knowledge base, not per workspace
 *
 * The embedding settings live on `knowledge_base`, next to the `embedding_model` and
 * `embedding_dimensions` columns that were already there. Vectors are only comparable
 * with vectors from the same model, and retrieval always filters to one base before it
 * ranks, so a base is the unit that has to be internally consistent. A workspace-wide
 * setting would make switching models an all-or-nothing re-index of every base at once;
 * per base, a workspace can move one base, check its answers, then move the next.
 *
 * The *key* is still per workspace: the base names which stored credential to read
 * (`credentialProvider`), and the secret itself stays in `provider_credential`, read
 * only through `getCredential`.
 *
 * ## The storage width, and why vectors are zero-padded into it
 *
 * pgvector needs a fixed width in the column type to build an HNSW index, and
 * `knowledge_chunk.embedding` is `vector(1536)`. Rather than one table per width, a
 * narrower vector is padded with trailing zeros up to 1536. That changes nothing a
 * search can observe: appending zeros leaves the dot product and both norms exactly as
 * they were, so cosine distance, inner product, and L2 distance between two padded
 * vectors equal the distances between the originals. The query vector at retrieval
 * time is padded the same way, with `toStorageVector`.
 *
 * What padding cannot do is mix models. A 768-wide vector padded to 1536 is still only
 * comparable with other vectors from the same model, which is why changing the model
 * deletes the base's chunks (see `planEmbeddingChange`) instead of leaving old vectors
 * beside new ones.
 *
 * A model wider than 1536 is rejected when it is configured. Widening the column would
 * cost every existing base the larger index, and HNSW over `vector` stops at 2000
 * dimensions anyway.
 */
export const EMBEDDING_STORAGE_DIMENSIONS = 1536;

/** OpenAI's API root. The default base URL, and the only endpoint before this was configurable. */
export const DEFAULT_EMBEDDING_BASE_URL = "https://api.openai.com/v1";

/** The default model, matching the `knowledge_base.embedding_model` column default. */
export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";

/**
 * An OpenAI-compatible embeddings endpoint: OpenAI itself, or Ollama, vLLM, LM Studio,
 * Hugging Face TEI, LiteLLM, and the hosted providers that copy the same request shape.
 */
export const embeddingConfigSchema = z.object({
  /**
   * The API root, without `/embeddings`: `https://api.openai.com/v1`,
   * `http://localhost:11434/v1`. Plain http is allowed because a self-hosted model on
   * the same machine or network is the main reason to change this at all.
   */
  baseUrl: z
    .string()
    .trim()
    .pipe(z.url({ protocol: /^https?$/, message: "Use an http or https URL." })),
  model: z.string().trim().min(1, "Name the embedding model.").max(200),
  /** How wide the model's vectors are. Every response is checked against it. */
  dimensions: z
    .number()
    .int("Use a whole number of dimensions.")
    .min(1, "A model returns at least one dimension.")
    .max(
      EMBEDDING_STORAGE_DIMENSIONS,
      `Models wider than ${EMBEDDING_STORAGE_DIMENSIONS} dimensions are not supported.`,
    ),
  /**
   * Which stored credential's `apiKey` to send as a bearer token, by provider id
   * (`openai`, `custom`, ...). Null sends no `Authorization` header, for local
   * servers that take none.
   */
  credentialProvider: z.string().trim().min(1).nullable(),
});

export type EmbeddingConfig = z.infer<typeof embeddingConfigSchema>;

/** Trims trailing slashes, so `.../v1` and `.../v1/` are the same endpoint. */
function normaliseBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

/** The URL the embeddings request is sent to. */
export function embeddingsEndpoint(baseUrl: string): string {
  return `${normaliseBaseUrl(baseUrl)}/embeddings`;
}

/**
 * Whether moving from one configuration to another invalidates the stored vectors.
 *
 * A different model or width obviously does. A different base URL does too, even with
 * the same model name: two servers can serve different weights or quantisations under
 * one name, and nothing in the response would reveal it. Only a change of credential
 * leaves the vectors valid, since the key does not change what the model computes.
 */
export function requiresReembedding(
  previous: Pick<EmbeddingConfig, "baseUrl" | "model" | "dimensions">,
  next: Pick<EmbeddingConfig, "baseUrl" | "model" | "dimensions">,
): boolean {
  return (
    normaliseBaseUrl(previous.baseUrl) !== normaliseBaseUrl(next.baseUrl) ||
    previous.model.trim() !== next.model.trim() ||
    previous.dimensions !== next.dimensions
  );
}

/**
 * What saving new embedding settings does to a knowledge base.
 *
 * - `unchanged`: nothing to write.
 * - `update`: write the settings; the stored vectors stay valid.
 * - `reembed`: write the settings, delete every chunk in the base, and queue every
 *   source again.
 * - `confirmation_required`: the change would invalidate indexed chunks and the caller
 *   did not confirm. Re-indexing costs embedding fees and empties the base until the
 *   worker catches up, so it never happens as a side effect of an unconfirmed save.
 */
export type EmbeddingChangePlan =
  | { readonly kind: "unchanged" }
  | { readonly kind: "update" }
  | { readonly kind: "reembed" }
  | { readonly kind: "confirmation_required"; readonly chunkCount: number };

export function planEmbeddingChange(params: {
  readonly current: EmbeddingConfig;
  readonly next: EmbeddingConfig;
  /** How many chunks the base holds now. */
  readonly chunkCount: number;
  /** Whether the user confirmed that re-indexing is intended. */
  readonly confirmReembed: boolean;
}): EmbeddingChangePlan {
  const { current, next } = params;

  if (!requiresReembedding(current, next)) {
    return current.credentialProvider === next.credentialProvider
      ? { kind: "unchanged" }
      : { kind: "update" };
  }

  // Nothing indexed yet, so nothing to invalidate. Sources are still queued again, so
  // one that failed under the old model gets another attempt under the new one.
  if (params.chunkCount === 0 || params.confirmReembed) return { kind: "reembed" };

  return { kind: "confirmation_required", chunkCount: params.chunkCount };
}

/**
 * Checks a vector against the configured width and pads it to the column's width.
 *
 * The check is exact rather than "at most 1536": a model that returns 1024 dimensions
 * when the base says 768 has been swapped or misconfigured, and padding its output
 * would store vectors that are not comparable with the rest of the base.
 */
export function toStorageVector(vector: readonly number[], dimensions: number): Result<number[]> {
  if (vector.length !== dimensions) {
    return err(
      appError(
        "provider_error",
        `The embedding model returned ${vector.length}-dimension vectors, but this knowledge base is set to ${dimensions}. Change the dimensions in its settings to match the model.`,
        { details: { expected: dimensions, received: vector.length }, retryable: false },
      ),
    );
  }
  if (dimensions > EMBEDDING_STORAGE_DIMENSIONS) {
    return err(
      appError(
        "invalid_input",
        `Embeddings wider than ${EMBEDDING_STORAGE_DIMENSIONS} dimensions cannot be stored.`,
        { details: { dimensions }, retryable: false },
      ),
    );
  }
  if (!vector.every((value) => Number.isFinite(value))) {
    // pgvector rejects NaN and Infinity, with an error that names the column rather
    // than the model that produced them.
    return err(
      appError("provider_error", "The embedding model returned a vector with a non-finite value.", {
        retryable: false,
      }),
    );
  }

  const padded = Array.from<number>({ length: EMBEDDING_STORAGE_DIMENSIONS }).fill(0);
  for (let index = 0; index < vector.length; index += 1) {
    padded[index] = vector[index] ?? 0;
  }
  return ok(padded);
}
