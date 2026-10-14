import type { ExternalKnowledgeBackend, Result } from "@voxai/core";
import type { Credentials } from "../types";

/**
 * A hosted knowledge store: where a knowledge base's text goes when its backend is not
 * the built-in pgvector store.
 *
 * Request and response, not streaming. Ingestion runs in the worker with no call in
 * progress, and search will run mid-call as one round trip. Every method returns a
 * `Result`, and every remote failure carries `retryable` so the worker can choose
 * between a retry and a dead letter.
 */

/** One source's text, as the worker extracted and chunked it. */
export type KnowledgeDocument = {
  /** Our `knowledge_source.id`, used as the document's key in the remote store. */
  readonly id: string;
  /** The URL or filename it came from. */
  readonly origin: string;
  readonly title: string | undefined;
  /** The full extracted text. */
  readonly text: string;
  /** Our deterministic chunks, for a backend that stores passages rather than documents. */
  readonly chunks: readonly string[];
};

/** One search hit. */
export type KnowledgePassage = {
  readonly content: string;
  /** The provider's relevance score, 0 to 1 for all three current providers. */
  readonly score: number;
  readonly origin: string | null;
  readonly title: string | null;
};

/** The backend variant for one provider id. */
export type KnowledgeBackendOf<Id extends ExternalKnowledgeBackend["provider"]> = Extract<
  ExternalKnowledgeBackend,
  { readonly provider: Id }
>;

type StoreParams<B extends ExternalKnowledgeBackend> = {
  readonly credentials: Credentials;
  readonly backend: B;
  readonly knowledgeBaseId: string;
  readonly signal?: AbortSignal | undefined;
};

export type KnowledgeStoreAdapter<B extends ExternalKnowledgeBackend> = {
  /**
   * Stores a document, replacing any earlier version under the same id, so running it
   * twice leaves one copy. `passageCount` is null when the provider chunks the text
   * itself and does not say into how many pieces.
   */
  readonly upsert: (
    params: StoreParams<B> & { readonly document: KnowledgeDocument },
  ) => Promise<Result<{ readonly passageCount: number | null }>>;
  /** Removes a document. Removing one that is not there succeeds. */
  readonly remove: (
    params: StoreParams<B> & { readonly documentId: string },
  ) => Promise<Result<void>>;
  readonly search: (
    params: StoreParams<B> & { readonly query: string; readonly topK: number },
  ) => Promise<Result<readonly KnowledgePassage[]>>;
};
