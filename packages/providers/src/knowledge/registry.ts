import type { ExternalKnowledgeBackend, Result, RunnableKnowledgeProviderId } from "@voxai/core";
import type { Credentials } from "../types";
import { cloudflareAiSearchAdapter } from "./cloudflare-ai-search";
import { mem0Adapter } from "./mem0";
import { supermemoryAdapter } from "./supermemory";
import type {
  KnowledgeBackendOf,
  KnowledgeDocument,
  KnowledgePassage,
  KnowledgeStoreAdapter,
} from "./types";

/**
 * The hosted knowledge stores, by provider id.
 *
 * Keyed by exactly the catalogue's runnable knowledge ids, each with the adapter for its
 * own backend variant: a runnable provider with no adapter, or an adapter for a provider
 * marked not runnable, fails the typecheck.
 */
export const knowledgeStoreAdapters = {
  "cloudflare-ai-search": cloudflareAiSearchAdapter,
  supermemory: supermemoryAdapter,
  mem0: mem0Adapter,
} satisfies {
  readonly [Id in RunnableKnowledgeProviderId]: KnowledgeStoreAdapter<KnowledgeBackendOf<Id>>;
};

/** One knowledge base's store, with its backend's settings already applied. */
export type KnowledgeStore = {
  readonly upsert: (params: {
    readonly credentials: Credentials;
    readonly knowledgeBaseId: string;
    readonly document: KnowledgeDocument;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<Result<{ readonly passageCount: number | null }>>;
  readonly remove: (params: {
    readonly credentials: Credentials;
    readonly knowledgeBaseId: string;
    readonly documentId: string;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<Result<void>>;
  readonly search: (params: {
    readonly credentials: Credentials;
    readonly knowledgeBaseId: string;
    readonly query: string;
    readonly topK: number;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<Result<readonly KnowledgePassage[]>>;
};

function bind<B extends ExternalKnowledgeBackend>(
  adapter: KnowledgeStoreAdapter<B>,
  backend: B,
): KnowledgeStore {
  return {
    upsert: (params) => adapter.upsert({ ...params, backend }),
    remove: (params) => adapter.remove({ ...params, backend }),
    search: (params) => adapter.search({ ...params, backend }),
  };
}

/**
 * The store for a knowledge base's backend.
 *
 * A switch rather than an index into the map: indexing by a union of ids yields a union
 * of adapters, none of which accepts the union of backends, and the switch is where each
 * backend meets the adapter for its own variant.
 */
export function knowledgeStoreFor(backend: ExternalKnowledgeBackend): KnowledgeStore {
  switch (backend.provider) {
    case "cloudflare-ai-search":
      return bind(knowledgeStoreAdapters["cloudflare-ai-search"], backend);
    case "supermemory":
      return bind(knowledgeStoreAdapters.supermemory, backend);
    case "mem0":
      return bind(knowledgeStoreAdapters.mem0, backend);
  }
}
