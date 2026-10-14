import assert from "node:assert/strict";
import { test } from "node:test";
import { scriptFetch } from "../testing/fake-fetch";
import { cloudflareAiSearchAdapter } from "./cloudflare-ai-search";
import type { KnowledgeDocument } from "./types";

const accountId = "0123456789abcdef0123456789abcdef";
const credentials = { accountId, apiToken: "cloudflare-test-token" };
const backend = {
  provider: "cloudflare-ai-search",
  namespace: "default",
  instance: "help-centre",
} as const;
const knowledgeBaseId = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
const instanceUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai-search/namespaces/default/instances/help-centre`;

const document: KnowledgeDocument = {
  id: "11111111-2222-4333-8444-555555555555",
  origin: "https://example.com/returns",
  title: "Returns policy",
  text: "Items can be returned within 30 days.",
  chunks: ["Items can be returned within 30 days."],
};
const key = `${document.id}.md`;

/** An item as the Items API returns it. */
function item(
  overrides: { readonly id?: string; readonly status?: string; readonly error?: string } = {},
) {
  return {
    id: "item-1",
    key,
    status: "queued",
    checksum: "abc",
    chunks_count: 0,
    created_at: "2026-10-14T00:00:00Z",
    file_size: 40,
    last_seen_at: "2026-10-14T00:00:00Z",
    metadata: {},
    namespace: "default",
    next_action: "INDEX",
    source_id: "builtin",
    ...overrides,
  };
}

test("upsert uploads the text as a Markdown file named after the source", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { success: true, result: item() } }));

  const result = await cloudflareAiSearchAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });

  assert.deepEqual(result, { ok: true, value: { passageCount: null } });
  const [request] = sent;
  assert.ok(request);
  assert.equal(request.method, "POST");
  assert.equal(request.url, `${instanceUrl}/items`);
  assert.equal(request.authorization, "Bearer cloudflare-test-token");
  const file = request.form?.get("file");
  assert.ok(file instanceof File, "the body is multipart with a file field");
  assert.equal(file.name, key);
  assert.equal(
    await file.text(),
    "# Returns policy\n\nSource: https://example.com/returns\n\nItems can be returned within 30 days.",
  );
});

test("upsert replaces an existing file when the key is taken", async (t) => {
  let uploads = 0;
  const sent = scriptFetch(t, (request) => {
    if (request.method === "POST") {
      uploads += 1;
      return uploads === 1
        ? { status: 409, json: { success: false, errors: [{ message: "exists" }] } }
        : { json: { success: true, result: item({ id: "item-2" }) } };
    }
    if (request.method === "GET") return { json: { success: true, result: [item()] } };
    return { json: { success: true, result: { key } } };
  });

  const result = await cloudflareAiSearchAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });

  assert.deepEqual(result, { ok: true, value: { passageCount: null } });
  assert.deepEqual(
    sent.map((request) => `${request.method} ${request.url}`),
    [
      `POST ${instanceUrl}/items`,
      `GET ${instanceUrl}/items?key=${encodeURIComponent(key)}&source=builtin`,
      `DELETE ${instanceUrl}/items/item-1`,
      `POST ${instanceUrl}/items`,
    ],
  );
});

test("upsert retries later when the old file is still being removed", async (t) => {
  scriptFetch(t, (request) => {
    if (request.method === "POST") return { status: 409, json: { success: false } };
    if (request.method === "GET") return { json: { success: true, result: [item()] } };
    return { json: { success: true, result: { key } } };
  });

  const result = await cloudflareAiSearchAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.retryable, true);
});

test("upsert reports a rejected token as credential_missing", async (t) => {
  scriptFetch(t, () => ({ status: 403, json: { success: false } }));
  const result = await cloudflareAiSearchAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
});

test("upsert refuses an account id that would change the path, before any request", async (t) => {
  const sent = scriptFetch(t, () => ({ json: {} }));
  const result = await cloudflareAiSearchAdapter.upsert({
    credentials: { ...credentials, accountId: "abc/../../user" },
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
  assert.equal(sent.length, 0);
});

test("upsert fails a file Cloudflare reports it could not index", async (t) => {
  scriptFetch(t, () => ({
    json: { success: true, result: item({ status: "error", error: "unsupported" }) },
  }));
  const result = await cloudflareAiSearchAdapter.upsert({
    credentials,
    backend,
    knowledgeBaseId,
    document,
  });
  assert.ok(!result.ok);
  assert.equal(result.error.retryable, false);
  assert.match(result.error.message, /unsupported/);
});

test("remove finds the item by key and deletes it by id", async (t) => {
  const sent = scriptFetch(t, (request) =>
    request.method === "GET"
      ? { json: { success: true, result: [item()] } }
      : { json: { success: true, result: { key } } },
  );

  const result = await cloudflareAiSearchAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.deepEqual(
    sent.map((request) => `${request.method} ${request.url}`),
    [
      `GET ${instanceUrl}/items?key=${encodeURIComponent(key)}&source=builtin`,
      `DELETE ${instanceUrl}/items/item-1`,
    ],
  );
});

test("remove succeeds when the file is not there, or is already gone", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { success: true, result: [] } }));
  const absent = await cloudflareAiSearchAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });
  assert.deepEqual(absent, { ok: true, value: undefined });
  assert.equal(sent.length, 1);

  t.mock.restoreAll();
  scriptFetch(t, (request) =>
    request.method === "GET"
      ? { json: { success: true, result: [item()] } }
      : { status: 404, json: { success: false } },
  );
  const gone = await cloudflareAiSearchAdapter.remove({
    credentials,
    backend,
    knowledgeBaseId,
    documentId: document.id,
  });
  assert.deepEqual(gone, { ok: true, value: undefined });
});

test("search sends the query with a capped result count and reads the chunks", async (t) => {
  const sent = scriptFetch(t, () => ({
    json: {
      success: true,
      result: {
        query_kind: "text",
        search_query: "return window",
        chunks: [
          {
            id: "chunk-1",
            type: "text",
            text: "Items can be returned within 30 days.",
            score: 0.71,
            item: { key, timestamp: 1 },
          },
        ],
      },
    },
  }));

  const result = await cloudflareAiSearchAdapter.search({
    credentials,
    backend,
    knowledgeBaseId,
    query: "return window",
    topK: 80,
  });

  assert.deepEqual(result, {
    ok: true,
    value: [
      { content: "Items can be returned within 30 days.", score: 0.71, origin: null, title: null },
    ],
  });
  assert.equal(sent[0]?.url, `${instanceUrl}/search`);
  assert.deepEqual(JSON.parse(sent[0]?.body ?? "null"), {
    query: "return window",
    ai_search_options: { retrieval: { max_num_results: 50 } },
  });
});
