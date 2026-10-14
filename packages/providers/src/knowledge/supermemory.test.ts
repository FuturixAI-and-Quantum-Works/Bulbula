import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonValueSchema, type JsonValue } from "@voxai/core";
import { scriptFetch } from "../testing/fake-fetch";
import { supermemoryAdapter } from "./supermemory";
import type { KnowledgeDocument } from "./types";

const knowledgeBaseId = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
const namespaceUrl = `https://api.supermemory.ai/ns/voxai-kb-${knowledgeBaseId}`;
const credentials = { apiKey: "supermemory-test-key" };
const backend = { provider: "supermemory" } as const;

const document: KnowledgeDocument = {
  id: "11111111-2222-4333-8444-555555555555",
  origin: "https://example.com/returns",
  title: "Returns policy",
  text: "Items can be returned within 30 days.",
  chunks: ["Items can be returned within 30 days."],
};

function jsonBody(body: string | null): JsonValue {
  assert.ok(body !== null, "the request has a body");
  return jsonValueSchema.parse(JSON.parse(body));
}

test("upsert replaces the document in place when it already exists", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { id: document.id, status: "queued" } }));

  const result = await supermemoryAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });

  assert.deepEqual(result, { ok: true, value: { passageCount: null } });
  assert.equal(sent.length, 1);
  const [request] = sent;
  assert.ok(request);
  assert.equal(request.method, "PATCH");
  assert.equal(request.url, `${namespaceUrl}/document/${document.id}`);
  assert.equal(request.authorization, "Bearer supermemory-test-key");
  assert.deepEqual(jsonBody(request.body), {
    content: document.text,
    metadata: { origin: document.origin, title: document.title },
    taskType: "superrag",
  });
});

test("upsert adds the document under our id when the update finds none", async (t) => {
  const sent = scriptFetch(t, (request) =>
    request.method === "PATCH"
      ? { status: 404, json: { error: "Document not found in this namespace" } }
      : { json: { id: document.id, status: "queued" } },
  );

  const result = await supermemoryAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document: { ...document, title: undefined },
  });

  assert.deepEqual(result, { ok: true, value: { passageCount: null } });
  assert.deepEqual(
    sent.map((request) => [request.method, request.url]),
    [
      ["PATCH", `${namespaceUrl}/document/${document.id}`],
      ["POST", `${namespaceUrl}/document`],
    ],
  );
  assert.deepEqual(jsonBody(sent[1]?.body ?? null), {
    content: document.text,
    metadata: { origin: document.origin },
    taskType: "superrag",
    id: document.id,
  });
});

test("upsert reports a rejected key as credential_missing", async (t) => {
  scriptFetch(t, () => ({ status: 401, json: { error: "Unauthorized" } }));
  const result = await supermemoryAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(result.error.retryable, false);
});

test("upsert treats a 5xx as retryable and a body it cannot read as not", async (t) => {
  scriptFetch(t, () => ({ status: 503, json: { error: "busy" } }));
  const unavailable = await supermemoryAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!unavailable.ok);
  assert.equal(unavailable.error.retryable, true);

  t.mock.restoreAll();
  scriptFetch(t, () => ({ json: { unexpected: true } }));
  const unreadable = await supermemoryAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!unreadable.ok);
  assert.equal(unreadable.error.code, "provider_error");
  assert.equal(unreadable.error.retryable, false);
});

test("upsert fails a document Supermemory reports as failed", async (t) => {
  scriptFetch(t, () => ({ json: { id: document.id, status: "failed" } }));
  const result = await supermemoryAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.retryable, false);
});

test("upsert needs a key before it sends anything", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await supermemoryAdapter.upsert({
    credentials: {},
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(sent.length, 0);
});

test("remove deletes the document by id", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { count: 1, errors: [] } }));

  const result = await supermemoryAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.equal(sent[0]?.method, "DELETE");
  assert.equal(sent[0]?.url, `${namespaceUrl}/document`);
  assert.deepEqual(jsonBody(sent[0]?.body ?? null), { ids: [document.id] });
});

test("remove succeeds for a document that is not there", async (t) => {
  scriptFetch(t, () => ({
    json: { count: 0, errors: [{ id: document.id, error: "Document not found" }] },
  }));
  const reported = await supermemoryAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });
  assert.deepEqual(reported, { ok: true, value: undefined });

  t.mock.restoreAll();
  scriptFetch(t, () => ({ status: 404, json: { error: "Namespace not found" } }));
  const missingNamespace = await supermemoryAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });
  assert.deepEqual(missingNamespace, { ok: true, value: undefined });
});

test("remove retries any other per-document failure", async (t) => {
  scriptFetch(t, () => ({
    json: { count: 0, errors: [{ id: document.id, error: "Storage unavailable" }] },
  }));
  const result = await supermemoryAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.retryable, true);
});

test("search asks for chunks and reads passages with their attribution", async (t) => {
  const sent = scriptFetch(t, () => ({
    json: {
      results: [
        {
          id: "chunk-1",
          chunk: "Items can be returned within 30 days.",
          similarity: 0.82,
          metadata: { origin: document.origin, title: document.title },
          isLatest: true,
          isInference: false,
          system: { updatedAt: "2026-10-14T00:00:00Z" },
        },
        {
          id: "chunk-2",
          chunk: "Refunds take five days.",
          similarity: 0.41,
          metadata: { origin: 7 },
          isLatest: true,
          isInference: false,
          system: { updatedAt: "2026-10-14T00:00:00Z" },
        },
      ],
      searchTime: 12,
    },
  }));

  const result = await supermemoryAdapter.search({
    credentials,
    backend,
    knowledgeBaseId,
    query: "return window",
    topK: 500,
  });

  assert.deepEqual(result, {
    ok: true,
    value: [
      {
        content: "Items can be returned within 30 days.",
        score: 0.82,
        origin: document.origin,
        title: document.title,
      },
      { content: "Refunds take five days.", score: 0.41, origin: null, title: null },
    ],
  });
  assert.equal(sent[0]?.url, `${namespaceUrl}/search`);
  assert.deepEqual(jsonBody(sent[0]?.body ?? null), {
    query: "return window",
    searchMode: "chunks",
    limit: 100,
  });
});
