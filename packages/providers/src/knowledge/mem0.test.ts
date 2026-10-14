import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonValueSchema, type JsonValue } from "@voxai/core";
import { scriptFetch } from "../testing/fake-fetch";
import { mem0Adapter } from "./mem0";
import type { KnowledgeDocument } from "./types";

const knowledgeBaseId = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
const agentId = `voxai-kb-${knowledgeBaseId}`;
const credentials = { apiKey: "mem0-test-key" };
const backend = { provider: "mem0" } as const;

const document: KnowledgeDocument = {
  id: "11111111-2222-4333-8444-555555555555",
  origin: "https://example.com/returns",
  title: undefined,
  text: "First passage. Second passage.",
  chunks: ["First passage.", "Second passage."],
};

function jsonBody(body: string | null): JsonValue {
  assert.ok(body !== null, "the request has a body");
  return jsonValueSchema.parse(JSON.parse(body));
}

test("upsert lists the old memories, adds one per chunk verbatim, then deletes the old ones by id", async (t) => {
  const sent = scriptFetch(t, (request) => {
    if (request.url.includes("/v3/memories/?")) {
      return request.url.includes("page=1&")
        ? {
            json: {
              count: 2,
              next: "https://api.mem0.ai/v3/memories/?page=2",
              results: [{ id: "old-1" }],
            },
          }
        : { json: { count: 2, next: null, results: [{ id: "old-2" }] } };
    }
    if (request.url.endsWith("/v3/memories/add/")) {
      return { json: { event_id: "event-1", status: "PENDING" } };
    }
    return { json: { message: "Successfully deleted 2 memories" } };
  });

  const result = await mem0Adapter.upsert({ credentials, backend, knowledgeBaseId, document });

  assert.deepEqual(result, { ok: true, value: { passageCount: 2 } });
  assert.deepEqual(
    sent.map((request) => `${request.method} ${request.url}`),
    [
      "POST https://api.mem0.ai/v3/memories/?page=1&page_size=200",
      "POST https://api.mem0.ai/v3/memories/?page=2&page_size=200",
      "POST https://api.mem0.ai/v3/memories/add/",
      "POST https://api.mem0.ai/v3/memories/add/",
      "DELETE https://api.mem0.ai/v1/batch/",
    ],
  );
  for (const request of sent) {
    assert.equal(request.authorization, "Token mem0-test-key");
  }
  assert.deepEqual(jsonBody(sent[0]?.body ?? null), {
    filters: { AND: [{ agent_id: agentId }, { run_id: document.id }] },
  });
  assert.deepEqual(jsonBody(sent[2]?.body ?? null), {
    messages: [{ role: "user", content: "First passage." }],
    agent_id: agentId,
    run_id: document.id,
    metadata: { origin: document.origin },
    infer: false,
  });
  assert.deepEqual(jsonBody(sent[4]?.body ?? null), {
    memories: [{ memory_id: "old-1" }, { memory_id: "old-2" }],
  });
});

test("upsert of a new source deletes nothing", async (t) => {
  const sent = scriptFetch(t, (request) =>
    request.url.includes("/v3/memories/?")
      ? { json: { count: 0, next: null, results: [] } }
      : { json: { results: [{ id: "new-1", data: { memory: "x" }, event: "ADD" }] } },
  );

  const result = await mem0Adapter.upsert({ credentials, backend, knowledgeBaseId, document });

  assert.ok(result.ok);
  assert.equal(
    sent.some((request) => request.method === "DELETE"),
    false,
  );
});

test("upsert stops before deleting anything when an add fails", async (t) => {
  const sent = scriptFetch(t, (request) => {
    if (request.url.includes("/v3/memories/?")) {
      return { json: { count: 1, next: null, results: [{ id: "old-1" }] } };
    }
    return { status: 429, json: { error: "slow down" } };
  });

  const result = await mem0Adapter.upsert({ credentials, backend, knowledgeBaseId, document });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "rate_limited");
  assert.equal(result.error.retryable, true);
  assert.equal(
    sent.some((request) => request.method === "DELETE"),
    false,
  );
});

test("upsert reports a rejected key as credential_missing", async (t) => {
  scriptFetch(t, () => ({ status: 401, json: { detail: "Invalid API key" } }));
  const result = await mem0Adapter.upsert({ credentials, backend, knowledgeBaseId, document });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
});

test("remove deletes the source's memories by agent and run", async (t) => {
  const sent = scriptFetch(t, () => ({
    json: { message: "Delete in progress. This may take some time.", event_id: "event-1" },
  }));

  const result = await mem0Adapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.equal(sent[0]?.method, "DELETE");
  assert.equal(
    sent[0]?.url,
    `https://api.mem0.ai/v1/memories/?agent_id=${agentId}&run_id=${document.id}`,
  );
});

test("remove succeeds when nothing matches", async (t) => {
  scriptFetch(t, () => ({ status: 404, json: { error: "No memories found" } }));
  const result = await mem0Adapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });
  assert.deepEqual(result, { ok: true, value: undefined });
});

test("search filters to the base's agent and reads scores and attribution", async (t) => {
  const sent = scriptFetch(t, () => ({
    json: {
      results: [
        {
          id: "m-1",
          memory: "First passage.",
          score: 0.77,
          metadata: { origin: document.origin, title: "Returns" },
          created_at: "2026-10-14T00:00:00Z",
        },
        {
          id: "m-2",
          memory: "Second passage.",
          metadata: null,
          created_at: "2026-10-14T00:00:00Z",
        },
      ],
    },
  }));

  const result = await mem0Adapter.search({
    credentials,
    backend,
    knowledgeBaseId,
    query: "returns",
    topK: 5,
  });

  assert.deepEqual(result, {
    ok: true,
    value: [
      { content: "First passage.", score: 0.77, origin: document.origin, title: "Returns" },
      { content: "Second passage.", score: 0, origin: null, title: null },
    ],
  });
  assert.equal(sent[0]?.url, "https://api.mem0.ai/v3/memories/search/");
  assert.deepEqual(jsonBody(sent[0]?.body ?? null), {
    query: "returns",
    filters: { agent_id: agentId },
    top_k: 5,
  });
});

test("search treats a response without results as unreadable", async (t) => {
  scriptFetch(t, () => ({ json: [{ memory: "bare array" }] }));
  const result = await mem0Adapter.search({
    credentials,
    backend,
    knowledgeBaseId,
    query: "returns",
    topK: 5,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "provider_error");
});
