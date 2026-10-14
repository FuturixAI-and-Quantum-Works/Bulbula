import { knowledgeScope, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { requireCredential } from "../http";
import { probeRequest, type CredentialProbe, type RestEndpoint } from "../probe";
import type { Credentials } from "../types";
import { failedWithStatus, knowledgeRequest } from "./request";
import type {
  KnowledgeBackendOf,
  KnowledgeDocument,
  KnowledgePassage,
  KnowledgeStoreAdapter,
} from "./types";

/**
 * Mem0's Platform API.
 *
 * A knowledge base is an `agent_id`, `knowledgeScope(knowledgeBaseId)`, and a source is a
 * `run_id` under it, our source id, so removing a source is one delete by those two
 * filters. Each of the worker's chunks is stored as one memory, added with
 * `infer: false` so Mem0 keeps the text verbatim instead of running its fact-extraction
 * model over it.
 *
 * ## One chunk per request
 *
 * The add reference says `infer: false` stores each message verbatim, but not whether
 * several messages in one request become several memories or one. Sending each chunk in
 * its own request makes one memory per chunk under either reading, at the cost of more
 * requests, so a few are kept in flight at once.
 *
 * ## Replacing a source without racing the delete
 *
 * Delete-by-filter runs as a background job on Mem0's side (delete-memories reference).
 * Deleting a source's memories and then adding the new ones could let that job run after
 * the add and remove the new memories too. So `upsert` lists the ids already stored for
 * the source, adds the new chunks, and only then deletes the listed ids by id. A retry
 * after a partial run lists the partial additions as old and replaces them, so it
 * converges on one copy.
 */

const PROVIDER_ID = "mem0";
const BASE_URL = "https://api.mem0.ai";

/** Add requests kept in flight at once. Enough to overlap round trips, few enough to stay clear of rate limits. */
const ADD_CONCURRENCY = 4;
/** The largest page the list endpoint serves. */
const LIST_PAGE_SIZE = 200;
/** The most ids one batch delete accepts. */
const DELETE_BATCH_SIZE = 1000;
/** The most results one search returns. */
const MAX_TOP_K = 1000;

/**
 * An `agent_id` no knowledge base can have, for the probe: `knowledgeScope` always
 * appends a uuid, which this lacks.
 */
const PROBE_AGENT_ID = "voxai-credential-check";

export function mem0Endpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({
    baseUrl: BASE_URL,
    headers: { authorization: `Token ${apiKey.value}`, accept: "application/json" },
  });
}

/**
 * One page of one memory, filtered to an agent that cannot exist: a read that needs the
 * key and returns nothing. A `POST` because Mem0's list endpoint takes its filters in the
 * body. Mem0's SDK pings `/v1/ping/`, which the API reference does not document, so this
 * uses the documented list instead.
 */
export const mem0CredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const endpoint = mem0Endpoint(credentials);
  if (!endpoint.ok) return endpoint;
  return probeRequest({
    url: `${endpoint.value.baseUrl}/v3/memories/?page=1&page_size=1`,
    method: "POST",
    headers: { ...endpoint.value.headers, "content-type": "application/json" },
    body: JSON.stringify({ filters: { agent_id: PROBE_AGENT_ID } }),
    providerId: PROVIDER_ID,
    signal,
  });
};

const listResponseSchema = z.object({
  next: z.string().nullish(),
  results: z.array(z.object({ id: z.string() })),
});

/** Either the queued form or the synchronous one; neither field is read. */
const addResponseSchema = z.object({}).loose();

const acknowledgedSchema = z.unknown();

const passageMetadataSchema = z.object({
  origin: z.string().optional().catch(undefined),
  title: z.string().optional().catch(undefined),
});

const searchResponseSchema = z.object({
  results: z.array(
    z.object({
      memory: z.string(),
      score: z.number().optional(),
      metadata: passageMetadataSchema.nullish(),
    }),
  ),
});

type MemoryMetadata = { origin: string; title?: string };

function memoryMetadata(document: KnowledgeDocument): MemoryMetadata {
  const metadata: MemoryMetadata = { origin: document.origin };
  if (document.title !== undefined) metadata.title = document.title;
  return metadata;
}

/** Every memory id stored for one source, across pages. */
async function storedMemoryIds(params: {
  readonly endpoint: RestEndpoint;
  readonly agentId: string;
  readonly runId: string;
  readonly signal: AbortSignal | undefined;
}): Promise<Result<readonly string[]>> {
  const ids: string[] = [];
  for (let page = 1; ; page += 1) {
    // eslint-disable-next-line no-await-in-loop -- each page is asked for once the previous one says there is another
    const listed = await knowledgeRequest(
      {
        url: `${params.endpoint.baseUrl}/v3/memories/?page=${page}&page_size=${LIST_PAGE_SIZE}`,
        method: "POST",
        headers: { ...params.endpoint.headers, "content-type": "application/json" },
        providerId: PROVIDER_ID,
        body: JSON.stringify({
          filters: { AND: [{ agent_id: params.agentId }, { run_id: params.runId }] },
        }),
        signal: params.signal,
      },
      listResponseSchema,
    );
    if (!listed.ok) return listed;
    ids.push(...listed.value.results.map((memory) => memory.id));
    if (listed.value.next === null || listed.value.next === undefined) return ok(ids);
  }
}

export const mem0Adapter: KnowledgeStoreAdapter<KnowledgeBackendOf<"mem0">> = {
  async upsert({ credentials, knowledgeBaseId, document, signal }) {
    const endpoint = mem0Endpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const agentId = knowledgeScope(knowledgeBaseId);
    const headers = { ...endpoint.value.headers, "content-type": "application/json" };
    const metadata = memoryMetadata(document);

    const previous = await storedMemoryIds({
      endpoint: endpoint.value,
      agentId,
      runId: document.id,
      signal,
    });
    if (!previous.ok) return previous;

    for (let start = 0; start < document.chunks.length; start += ADD_CONCURRENCY) {
      const batch = document.chunks.slice(start, start + ADD_CONCURRENCY);
      // eslint-disable-next-line no-await-in-loop -- a bounded number in flight at once, by design
      const added = await Promise.all(
        batch.map((chunk) =>
          knowledgeRequest(
            {
              url: `${endpoint.value.baseUrl}/v3/memories/add/`,
              method: "POST",
              headers,
              providerId: PROVIDER_ID,
              body: JSON.stringify({
                messages: [{ role: "user", content: chunk }],
                agent_id: agentId,
                run_id: document.id,
                metadata,
                infer: false,
              }),
              signal,
            },
            addResponseSchema,
          ),
        ),
      );
      const failure = added.find((result) => !result.ok);
      if (failure !== undefined && !failure.ok) return failure;
    }

    for (let start = 0; start < previous.value.length; start += DELETE_BATCH_SIZE) {
      const ids = previous.value.slice(start, start + DELETE_BATCH_SIZE);
      // eslint-disable-next-line no-await-in-loop -- batches of the API's maximum, one after another
      const deleted = await knowledgeRequest(
        {
          url: `${endpoint.value.baseUrl}/v1/batch/`,
          method: "DELETE",
          headers,
          providerId: PROVIDER_ID,
          body: JSON.stringify({ memories: ids.map((id) => ({ memory_id: id })) }),
          signal,
        },
        acknowledgedSchema,
      );
      if (!deleted.ok) return deleted;
    }

    return ok({ passageCount: document.chunks.length });
  },

  async remove({ credentials, knowledgeBaseId, documentId, signal }) {
    const endpoint = mem0Endpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const query = new URLSearchParams({
      agent_id: knowledgeScope(knowledgeBaseId),
      run_id: documentId,
    });
    const deleted = await knowledgeRequest(
      {
        url: `${endpoint.value.baseUrl}/v1/memories/?${query.toString()}`,
        method: "DELETE",
        headers: endpoint.value.headers,
        providerId: PROVIDER_ID,
        signal,
      },
      acknowledgedSchema,
    );
    if (!deleted.ok) {
      return failedWithStatus(deleted.error, 404) ? ok(undefined) : deleted;
    }
    return ok(undefined);
  },

  async search({ credentials, knowledgeBaseId, query, topK, signal }) {
    const endpoint = mem0Endpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const found = await knowledgeRequest(
      {
        url: `${endpoint.value.baseUrl}/v3/memories/search/`,
        method: "POST",
        headers: { ...endpoint.value.headers, "content-type": "application/json" },
        providerId: PROVIDER_ID,
        body: JSON.stringify({
          query,
          filters: { agent_id: knowledgeScope(knowledgeBaseId) },
          top_k: Math.min(Math.max(Math.trunc(topK), 1), MAX_TOP_K),
        }),
        signal,
      },
      searchResponseSchema,
    );
    if (!found.ok) return found;

    return ok(
      found.value.results.map((result): KnowledgePassage => ({
        content: result.memory,
        score: result.score ?? 0,
        origin: result.metadata?.origin ?? null,
        title: result.metadata?.title ?? null,
      })),
    );
  },
};
