import { appError, err, knowledgeScope, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { requireCredential } from "../http";
import { endpointProbe, type CredentialProbe, type RestEndpoint } from "../probe";
import type { Credentials } from "../types";
import { failedWithStatus, knowledgeRequest } from "./request";
import type {
  KnowledgeBackendOf,
  KnowledgeDocument,
  KnowledgePassage,
  KnowledgeStoreAdapter,
} from "./types";

/**
 * Supermemory, API v5.
 *
 * Each knowledge base is one namespace, `knowledgeScope(knowledgeBaseId)`, and each
 * source is one document whose id is our source id. Supermemory chunks and embeds the
 * text itself, so the worker's chunks are not sent and the passage count is unknown.
 *
 * ## Replacing a document
 *
 * Adding a document under an id that already exists appends to it and keeps its history
 * (add-document reference). Updating one replaces its content and reprocesses it, and
 * answers 404 when the id is new (update-document reference). So `upsert` updates first
 * and adds only on that 404, which leaves one current version and never a window where
 * the source is missing from search.
 *
 * Documents are sent with `taskType: "superrag"`, which Supermemory describes as
 * optimising for retrieval without generating memories: a knowledge base wants its
 * passages back, not facts distilled from them.
 */

const PROVIDER_ID = "supermemory";
const BASE_URL = "https://api.supermemory.ai";

/** The most results one search returns, per the search reference. */
const MAX_SEARCH_LIMIT = 100;

export function supermemoryEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({ baseUrl: BASE_URL, headers: { authorization: `Bearer ${apiKey.value}` } });
}

/**
 * The organization's settings: a free read that needs the key. Supermemory documents no
 * whoami endpoint, and this is the cheapest authenticated `GET` it does document.
 */
export const supermemoryCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: supermemoryEndpoint,
  path: "/organization",
});

const documentStatusSchema = z.object({
  id: z.string().min(1),
  status: z.enum([
    "unknown",
    "queued",
    "extracting",
    "chunking",
    "embedding",
    "indexing",
    "done",
    "failed",
  ]),
});

const deleteResponseSchema = z.object({
  count: z.number().int(),
  errors: z.array(z.object({ id: z.string(), error: z.string() })),
});

/** Our own metadata keys, read leniently: a value of another type is treated as absent. */
const passageMetadataSchema = z.object({
  origin: z.string().optional().catch(undefined),
  title: z.string().optional().catch(undefined),
});

const searchResponseSchema = z.object({
  results: z.array(
    z.object({
      /** Set on chunk results, which is the mode this adapter asks for. */
      chunk: z.string().optional(),
      /** Set on memory results. Read as a fallback, in case one comes back anyway. */
      memory: z.string().optional(),
      similarity: z.number(),
      metadata: passageMetadataSchema.nullish(),
    }),
  ),
});

type DocumentMetadata = { origin: string; title?: string };

/** Built by assignment, so a source with no title sends no `title` key. */
function documentMetadata(document: KnowledgeDocument): DocumentMetadata {
  const metadata: DocumentMetadata = { origin: document.origin };
  if (document.title !== undefined) metadata.title = document.title;
  return metadata;
}

function namespacePath(knowledgeBaseId: string): string {
  return `/ns/${knowledgeScope(knowledgeBaseId)}`;
}

export const supermemoryAdapter: KnowledgeStoreAdapter<KnowledgeBackendOf<"supermemory">> = {
  async upsert({ credentials, knowledgeBaseId, document, signal }) {
    const endpoint = supermemoryEndpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const headers = { ...endpoint.value.headers, "content-type": "application/json" };
    const base = `${endpoint.value.baseUrl}${namespacePath(knowledgeBaseId)}/document`;
    const content = {
      content: document.text,
      metadata: documentMetadata(document),
      taskType: "superrag",
    };

    let stored = await knowledgeRequest(
      {
        url: `${base}/${encodeURIComponent(document.id)}`,
        method: "PATCH",
        headers,
        providerId: PROVIDER_ID,
        body: JSON.stringify(content),
        signal,
      },
      documentStatusSchema,
    );
    if (!stored.ok && failedWithStatus(stored.error, 404)) {
      stored = await knowledgeRequest(
        {
          url: base,
          method: "POST",
          headers,
          providerId: PROVIDER_ID,
          body: JSON.stringify({ ...content, id: document.id }),
          signal,
        },
        documentStatusSchema,
      );
    }
    if (!stored.ok) return stored;

    if (stored.value.status === "failed") {
      return err(
        appError("provider_error", "Supermemory could not process this document.", {
          details: { provider: PROVIDER_ID },
          retryable: false,
        }),
      );
    }
    return ok({ passageCount: null });
  },

  async remove({ credentials, knowledgeBaseId, documentId, signal }) {
    const endpoint = supermemoryEndpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const deleted = await knowledgeRequest(
      {
        url: `${endpoint.value.baseUrl}${namespacePath(knowledgeBaseId)}/document`,
        method: "DELETE",
        headers: { ...endpoint.value.headers, "content-type": "application/json" },
        providerId: PROVIDER_ID,
        body: JSON.stringify({ ids: [documentId] }),
        signal,
      },
      deleteResponseSchema,
    );
    if (!deleted.ok) {
      // A namespace that never held a document can answer 404, and it holds nothing to remove.
      return failedWithStatus(deleted.error, 404) ? ok(undefined) : deleted;
    }

    /*
      The reference lists per-document failures in `errors` without saying what an absent
      id produces. One that reads as "not found" is the outcome removal wanted; anything
      else is a real failure and is retried.
    */
    const failure = deleted.value.errors.find((entry) => !/not.?found/i.test(entry.error));
    if (failure !== undefined) {
      return err(
        appError("provider_error", `Supermemory could not remove the document: ${failure.error}`, {
          details: { provider: PROVIDER_ID },
          retryable: true,
        }),
      );
    }
    return ok(undefined);
  },

  async search({ credentials, knowledgeBaseId, query, topK, signal }) {
    const endpoint = supermemoryEndpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const found = await knowledgeRequest(
      {
        url: `${endpoint.value.baseUrl}${namespacePath(knowledgeBaseId)}/search`,
        method: "POST",
        headers: { ...endpoint.value.headers, "content-type": "application/json" },
        providerId: PROVIDER_ID,
        body: JSON.stringify({
          query,
          searchMode: "chunks",
          limit: Math.min(Math.max(Math.trunc(topK), 1), MAX_SEARCH_LIMIT),
        }),
        signal,
      },
      searchResponseSchema,
    );
    if (!found.ok) {
      return failedWithStatus(found.error, 404) ? ok([]) : found;
    }

    return ok(
      found.value.results.flatMap((result): readonly KnowledgePassage[] => {
        const content = result.chunk ?? result.memory;
        if (content === undefined) return [];
        return [
          {
            content,
            score: result.similarity,
            origin: result.metadata?.origin ?? null,
            title: result.metadata?.title ?? null,
          },
        ];
      }),
    );
  },
};
