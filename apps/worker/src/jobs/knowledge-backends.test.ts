import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  appError,
  err,
  ok,
  type AppError,
  type ExternalKnowledgeBackend,
  type Job,
  type Result,
} from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import type { KnowledgeDocument, KnowledgeStore } from "@voxai/providers";
import { eq } from "drizzle-orm";
import type { StorageClient } from "../clients/storage-client";
import { createLogger } from "../observability/logger";
import type { DeliveredJob } from "../queue/types";
import { createKnowledgeIngestHandler, type CredentialLookup } from "./knowledge-ingest";
import { createKnowledgeRemoveHandler } from "./knowledge-remove";

/**
 * Ingestion and removal for a base whose backend is a hosted store, against a real
 * database and a fake store. Runs in this package's own database (see
 * `prepareTestDatabase`); skipped locally when `TEST_DATABASE_URL` is unset.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

const SOURCE_TEXT = "Items can be returned within 30 days of delivery. Refunds take five days.";

/** Object storage holding one plain-text file, so a `file` source needs no network. */
const storage: StorageClient = {
  bucket: "test",
  put: async ({ key, body }) => ok({ key, byteSize: body.byteLength }),
  get: async () => ok({ bytes: new TextEncoder().encode(SOURCE_TEXT), contentType: "text/plain" }),
};

type StoreCall =
  | { readonly method: "upsert"; readonly backend: string; readonly document: KnowledgeDocument }
  | { readonly method: "remove"; readonly backend: string; readonly documentId: string };

/** A store that records what it was asked and answers from the script. */
function fakeStore(script: {
  readonly upsert?: Result<{ readonly passageCount: number | null }>;
  readonly remove?: Result<void>;
}) {
  const calls: StoreCall[] = [];
  const knowledgeStoreFor = (backend: ExternalKnowledgeBackend): KnowledgeStore => ({
    upsert: async ({ document }) => {
      calls.push({ method: "upsert", backend: backend.provider, document });
      return script.upsert ?? ok({ passageCount: null });
    },
    remove: async ({ documentId }) => {
      calls.push({ method: "remove", backend: backend.provider, documentId });
      return script.remove ?? ok(undefined);
    },
    search: async () => ok([]),
  });
  return { calls, knowledgeStoreFor };
}

const connected: CredentialLookup = async () => ok({ apiKey: "store-test-key" });

const notConnected: CredentialLookup = async () =>
  err(
    appError("credential_missing", "Connect Mem0 on the Connections page.", { retryable: false }),
  );

const logger = createLogger("error");

function delivered(job: Job): DeliveredJob {
  return { id: randomUUID(), job, attempt: 1, maxAttempts: 3 };
}

function rateLimited(): AppError {
  return appError("rate_limited", "Supermemory is busy. This will be retried.", {
    retryable: true,
  });
}

describe(
  "hosted knowledge backends",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;

    before(async () => {
      const prepared = await prepareTestDatabase("worker_knowledge");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await closeDb();
    });

    async function createBase(params: {
      readonly backend: string;
      readonly backendSettings?: Record<string, string> | null;
    }) {
      const organizationId = randomUUID();
      const slug = `kb-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Knowledge", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Knowledge", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      const [base] = await db
        .insert(schema.knowledgeBase)
        .values({
          workspaceId: workspace.id,
          name: "Help centre",
          backend: params.backend,
          backendSettings: params.backendSettings ?? null,
        })
        .returning({ id: schema.knowledgeBase.id });
      assert.ok(base);
      const [source] = await db
        .insert(schema.knowledgeSource)
        .values({
          knowledgeBaseId: base.id,
          kind: "file",
          origin: "returns.txt",
          storageKey: "sources/returns.txt",
        })
        .returning({ id: schema.knowledgeSource.id });
      assert.ok(source);
      return { workspaceId: workspace.id, knowledgeBaseId: base.id, sourceId: source.id };
    }

    async function statuses(ids: { readonly knowledgeBaseId: string; readonly sourceId: string }) {
      const [source] = await db
        .select({
          status: schema.knowledgeSource.status,
          chunkCount: schema.knowledgeSource.chunkCount,
          errorMessage: schema.knowledgeSource.errorMessage,
        })
        .from(schema.knowledgeSource)
        .where(eq(schema.knowledgeSource.id, ids.sourceId));
      const [base] = await db
        .select({ status: schema.knowledgeBase.status })
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.id, ids.knowledgeBaseId));
      return { source, base: base?.status };
    }

    function ingest(store: ReturnType<typeof fakeStore>, credentialFor = connected) {
      return createKnowledgeIngestHandler({
        logger,
        storage,
        outbound: { allowsPrivateNetworks: false },
        embeddingFor: () => assert.fail("a hosted backend never embeds"),
        knowledgeStoreFor: store.knowledgeStoreFor,
        credentialFor,
      });
    }

    it("hands the extracted text to the store under the source id and marks both ready", async () => {
      const ids = await createBase({ backend: "supermemory" });
      const store = fakeStore({});

      const outcome = await ingest(store)(delivered({ kind: "knowledge.ingest", payload: ids }));

      assert.deepEqual(outcome, { status: "completed" });
      assert.equal(store.calls.length, 1);
      const [call] = store.calls;
      assert.ok(call?.method === "upsert");
      assert.equal(call.backend, "supermemory");
      assert.equal(call.document.id, ids.sourceId);
      assert.equal(call.document.origin, "returns.txt");
      assert.equal(call.document.text, SOURCE_TEXT);
      assert.ok(call.document.chunks.length > 0);
      const rows = await statuses(ids);
      assert.equal(rows.source?.status, "ready");
      // The provider did not say how many passages it made, so the worker's own count stands.
      assert.equal(rows.source?.chunkCount, call.document.chunks.length);
      assert.equal(rows.base, "ready");
    });

    it("records the provider's passage count when it reports one", async () => {
      const ids = await createBase({
        backend: "cloudflare-ai-search",
        backendSettings: { namespace: "default", instance: "help-centre" },
      });
      const store = fakeStore({ upsert: ok({ passageCount: 7 }) });

      await ingest(store)(delivered({ kind: "knowledge.ingest", payload: ids }));

      assert.equal(store.calls[0]?.backend, "cloudflare-ai-search");
      assert.equal((await statuses(ids)).source?.chunkCount, 7);
    });

    it("retries a retryable store failure without failing the base", async () => {
      const ids = await createBase({ backend: "supermemory" });
      const store = fakeStore({ upsert: err(rateLimited()) });

      const outcome = await ingest(store)(delivered({ kind: "knowledge.ingest", payload: ids }));

      assert.deepEqual(outcome, { status: "retry", reason: "rate_limited" });
      const rows = await statuses(ids);
      assert.equal(rows.source?.status, "failed");
      assert.equal(rows.source?.errorMessage, "Supermemory is busy. This will be retried.");
      assert.equal(rows.base, "processing");
    });

    it("dead-letters and fails the base when the provider is not connected", async () => {
      const ids = await createBase({ backend: "mem0" });
      const store = fakeStore({});

      const outcome = await ingest(
        store,
        notConnected,
      )(delivered({ kind: "knowledge.ingest", payload: ids }));

      assert.deepEqual(outcome, { status: "dead_letter", reason: "credential_missing" });
      assert.equal(store.calls.length, 0);
      assert.equal((await statuses(ids)).base, "failed");
    });

    it("dead-letters a base whose stored backend settings do not parse", async () => {
      const ids = await createBase({ backend: "cloudflare-ai-search", backendSettings: null });
      const store = fakeStore({});

      const outcome = await ingest(store)(delivered({ kind: "knowledge.ingest", payload: ids }));

      assert.deepEqual(outcome, { status: "dead_letter", reason: "invalid knowledge backend" });
      assert.equal(store.calls.length, 0);
      const rows = await statuses(ids);
      assert.equal(rows.source?.status, "failed");
      assert.equal(rows.base, "failed");
    });

    function removeHandler(store: ReturnType<typeof fakeStore>) {
      return createKnowledgeRemoveHandler({
        logger,
        knowledgeStoreFor: store.knowledgeStoreFor,
        credentialFor: connected,
      });
    }

    it("removes a deleted source from the base's store by its id", async () => {
      const ids = await createBase({ backend: "mem0" });
      await db.delete(schema.knowledgeSource).where(eq(schema.knowledgeSource.id, ids.sourceId));
      const store = fakeStore({});

      const outcome = await removeHandler(store)(
        delivered({ kind: "knowledge.remove", payload: ids }),
      );

      assert.deepEqual(outcome, { status: "completed" });
      assert.deepEqual(store.calls, [
        { method: "remove", backend: "mem0", documentId: ids.sourceId },
      ]);
    });

    it("completes a removal for a built-in base without touching any store", async () => {
      const ids = await createBase({ backend: "builtin" });
      const store = fakeStore({});

      const outcome = await removeHandler(store)(
        delivered({ kind: "knowledge.remove", payload: ids }),
      );

      assert.deepEqual(outcome, { status: "completed" });
      assert.equal(store.calls.length, 0);
    });

    it("retries a removal the store could not finish", async () => {
      const ids = await createBase({ backend: "supermemory" });
      const store = fakeStore({ remove: err(rateLimited()) });

      const outcome = await removeHandler(store)(
        delivered({ kind: "knowledge.remove", payload: ids }),
      );

      assert.deepEqual(outcome, { status: "retry", reason: "rate_limited" });
    });

    it("skips a removal for a base in another workspace", async () => {
      const ids = await createBase({ backend: "supermemory" });
      const other = await createBase({ backend: "supermemory" });
      const store = fakeStore({});

      const outcome = await removeHandler(store)(
        delivered({
          kind: "knowledge.remove",
          payload: { ...ids, workspaceId: other.workspaceId },
        }),
      );

      assert.equal(outcome.status, "skipped");
      assert.equal(store.calls.length, 0);
    });
  },
);
