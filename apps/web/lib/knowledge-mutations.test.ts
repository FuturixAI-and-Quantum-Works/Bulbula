import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { knowledgeIngestKey, knowledgeRemoveKey, parseJob } from "@voxai/core";
import { closeDb, enqueueJob, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { and, eq, sql } from "drizzle-orm";
import {
  addWorkspaceUrlSource,
  createWorkspaceKnowledgeBase,
  deleteWorkspaceSource,
  updateWorkspaceEmbeddingSettings,
} from "./knowledge-mutations";

/**
 * Knowledge base mutations against a real database.
 *
 * The name check is the unique index itself, so only Postgres can show that two
 * concurrent creates end in one base and one sentence rather than a server error. Runs in
 * this package's own database, which other web test files share, so every test makes its
 * own workspace. Skipped locally when `TEST_DATABASE_URL` is unset; CI fails rather than
 * skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe(
  "knowledge mutations",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;

    before(async () => {
      const prepared = await prepareTestDatabase("web");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await closeDb();
    });

    async function createWorkspace(): Promise<string> {
      const organizationId = randomUUID();
      const slug = `knowledge-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Knowledge", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Knowledge", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      return workspace.id;
    }

    async function createSource(knowledgeBaseId: string): Promise<string> {
      const [source] = await db
        .insert(schema.knowledgeSource)
        .values({ knowledgeBaseId, kind: "url", origin: "https://example.com/", status: "pending" })
        .returning({ id: schema.knowledgeSource.id });
      assert.ok(source);
      return source.id;
    }

    const create = (workspaceId: string, name: string) =>
      createWorkspaceKnowledgeBase(db, {
        workspaceId,
        name,
        description: undefined,
        backend: { provider: "builtin" },
      });

    it("gives two concurrent creates of one name one base and one sentence", async () => {
      const workspaceId = await createWorkspace();

      const results = await Promise.all([
        create(workspaceId, "Returns policy"),
        create(workspaceId, "Returns policy"),
      ]);

      assert.equal(results.filter((result) => result.status === "created").length, 1);
      assert.deepEqual(
        results.find((result) => result.status === "error"),
        {
          status: "error",
          message: "This workspace already has a knowledge base with that name.",
        },
      );
    });

    /** A base in the workspace that has finished indexing, so adding to it reopens it. */
    async function createReadyBase(workspaceId: string, name: string): Promise<string> {
      const created = await create(workspaceId, name);
      assert.equal(created.status, "created");
      const knowledgeBaseId = created.status === "created" ? created.knowledgeBaseId : "";
      await db
        .update(schema.knowledgeBase)
        .set({ status: "ready" })
        .where(eq(schema.knowledgeBase.id, knowledgeBaseId));
      return knowledgeBaseId;
    }

    async function sourcesOf(knowledgeBaseId: string) {
      return db
        .select({ id: schema.knowledgeSource.id, status: schema.knowledgeSource.status })
        .from(schema.knowledgeSource)
        .where(eq(schema.knowledgeSource.knowledgeBaseId, knowledgeBaseId));
    }

    async function ingestJobsFor(sourceId: string) {
      return db
        .select({
          id: schema.job.id,
          idempotencyKey: schema.job.idempotencyKey,
          payload: schema.job.payload,
        })
        .from(schema.job)
        .where(
          and(
            eq(schema.job.kind, "knowledge.ingest"),
            eq(schema.job.idempotencyKey, knowledgeIngestKey(sourceId)),
          ),
        );
    }

    it("writes the source, reopens a ready base and queues one ingest", async () => {
      const workspaceId = await createWorkspace();
      const knowledgeBaseId = await createReadyBase(workspaceId, "Help centre");

      const result = await addWorkspaceUrlSource(db, {
        workspaceId,
        knowledgeBaseId,
        url: "https://example.com/help",
      });

      assert.deepEqual(result, { status: "ok" });
      const sources = await sourcesOf(knowledgeBaseId);
      assert.equal(sources.length, 1);
      const source = sources[0];
      assert.ok(source);
      assert.equal(source.status, "pending");
      const [base] = await db
        .select({ status: schema.knowledgeBase.status })
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.id, knowledgeBaseId));
      assert.equal(base?.status, "pending");

      const jobs = await ingestJobsFor(source.id);
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0]?.idempotencyKey, `kb-ingest:${source.id}`);
      assert.deepEqual(jobs[0]?.payload, { workspaceId, knowledgeBaseId, sourceId: source.id });
    });

    it("deduplicates a second enqueue for the source while the first is pending", async () => {
      const workspaceId = await createWorkspace();
      const knowledgeBaseId = await createReadyBase(workspaceId, "Pricing");
      await addWorkspaceUrlSource(db, {
        workspaceId,
        knowledgeBaseId,
        url: "https://example.com/pricing",
      });
      const [source] = await sourcesOf(knowledgeBaseId);
      assert.ok(source);
      const [queued] = await ingestJobsFor(source.id);
      assert.ok(queued);

      const again = await enqueueJob(
        db,
        {
          kind: "knowledge.ingest",
          payload: { workspaceId, knowledgeBaseId, sourceId: source.id },
        },
        { idempotencyKey: knowledgeIngestKey(source.id) },
      );

      assert.deepEqual(again, { id: queued.id, deduplicated: true });
      assert.equal((await ingestJobsFor(source.id)).length, 1);
    });

    it("refuses a base from another workspace and writes no source and no job", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const foreignBaseId = await createReadyBase(otherWorkspaceId, "Theirs");

      const result = await addWorkspaceUrlSource(db, {
        workspaceId,
        knowledgeBaseId: foreignBaseId,
        url: "https://example.com/theirs",
      });

      assert.deepEqual(result, {
        status: "error",
        message: "That knowledge base is not in this workspace.",
      });
      assert.equal((await sourcesOf(foreignBaseId)).length, 0);
      const jobs = await db
        .select({ id: schema.job.id })
        .from(schema.job)
        .where(
          and(
            eq(schema.job.kind, "knowledge.ingest"),
            sql`${schema.job.payload}->>'knowledgeBaseId' = ${foreignBaseId}`,
          ),
        );
      assert.equal(jobs.length, 0);
    });

    it("stores a payload the worker parses", async () => {
      const workspaceId = await createWorkspace();
      const knowledgeBaseId = await createReadyBase(workspaceId, "Contract");
      await addWorkspaceUrlSource(db, {
        workspaceId,
        knowledgeBaseId,
        url: "https://example.com/contract",
      });
      const [source] = await sourcesOf(knowledgeBaseId);
      assert.ok(source);
      const [row] = await ingestJobsFor(source.id);
      assert.ok(row);

      assert.notEqual(parseJob("knowledge.ingest", row.payload), null);
    });

    it("refuses to delete a source from another workspace", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const foreign = await create(otherWorkspaceId, "Theirs");
      assert.equal(foreign.status, "created");
      const knowledgeBaseId = foreign.status === "created" ? foreign.knowledgeBaseId : "";
      const sourceId = await createSource(knowledgeBaseId);

      assert.deepEqual(
        await deleteWorkspaceSource(db, { workspaceId, knowledgeBaseId, sourceId }),
        { status: "error", message: "That source is not in this workspace." },
      );
      const remaining = await db
        .select({ id: schema.knowledgeSource.id })
        .from(schema.knowledgeSource)
        .where(eq(schema.knowledgeSource.id, sourceId));
      assert.equal(remaining.length, 1);
    });

    /** A credential row for the provider. Its ciphertext is never decrypted here. */
    async function connect(workspaceId: string, provider: string): Promise<void> {
      await db.insert(schema.providerCredential).values({
        workspaceId,
        provider,
        kind: "knowledge",
        ciphertext: "unused",
        iv: "unused",
        authTag: "unused",
        wrappedDataKey: "unused",
      });
    }

    const supermemory = { provider: "supermemory" } as const;

    async function removeJobsFor(sourceId: string) {
      return db
        .select({ payload: schema.job.payload })
        .from(schema.job)
        .where(
          and(
            eq(schema.job.kind, "knowledge.remove"),
            eq(schema.job.idempotencyKey, knowledgeRemoveKey(sourceId)),
          ),
        );
    }

    it("refuses a hosted backend until its provider is connected, then stores it", async () => {
      const workspaceId = await createWorkspace();
      const params = { workspaceId, name: "Hosted", description: undefined, backend: supermemory };

      assert.deepEqual(await createWorkspaceKnowledgeBase(db, params), {
        status: "error",
        message: "Connect Supermemory on the Connections page first.",
      });
      assert.equal(
        (
          await db
            .select({ id: schema.knowledgeBase.id })
            .from(schema.knowledgeBase)
            .where(eq(schema.knowledgeBase.workspaceId, workspaceId))
        ).length,
        0,
      );

      await connect(workspaceId, "supermemory");
      const created = await createWorkspaceKnowledgeBase(db, params);
      assert.equal(created.status, "created");
      const [row] = await db
        .select({
          backend: schema.knowledgeBase.backend,
          backendSettings: schema.knowledgeBase.backendSettings,
        })
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.workspaceId, workspaceId));
      assert.deepEqual(row, { backend: "supermemory", backendSettings: null });
    });

    it("does not count another workspace's connection", async () => {
      const workspaceId = await createWorkspace();
      await connect(await createWorkspace(), "supermemory");

      const result = await createWorkspaceKnowledgeBase(db, {
        workspaceId,
        name: "Hosted",
        description: undefined,
        backend: supermemory,
      });

      assert.equal(result.status, "error");
    });

    it("queues removal from the hosted store with the source delete", async () => {
      const workspaceId = await createWorkspace();
      await connect(workspaceId, "supermemory");
      const created = await createWorkspaceKnowledgeBase(db, {
        workspaceId,
        name: "Hosted",
        description: undefined,
        backend: supermemory,
      });
      assert.equal(created.status, "created");
      const knowledgeBaseId = created.status === "created" ? created.knowledgeBaseId : "";
      const sourceId = await createSource(knowledgeBaseId);

      assert.deepEqual(
        await deleteWorkspaceSource(db, { workspaceId, knowledgeBaseId, sourceId }),
        {
          status: "ok",
        },
      );

      assert.equal((await sourcesOf(knowledgeBaseId)).length, 0);
      const jobs = await removeJobsFor(sourceId);
      assert.equal(jobs.length, 1);
      const [job] = jobs;
      assert.ok(job);
      assert.notEqual(parseJob("knowledge.remove", job.payload), null);
      assert.deepEqual(job.payload, { workspaceId, knowledgeBaseId, sourceId });
    });

    it("queues no removal when a built-in base loses a source", async () => {
      const workspaceId = await createWorkspace();
      const knowledgeBaseId = await createReadyBase(workspaceId, "Built in");
      const sourceId = await createSource(knowledgeBaseId);

      assert.deepEqual(
        await deleteWorkspaceSource(db, { workspaceId, knowledgeBaseId, sourceId }),
        {
          status: "ok",
        },
      );

      assert.equal((await removeJobsFor(sourceId)).length, 0);
    });

    it("refuses embedding settings for a hosted base", async () => {
      const workspaceId = await createWorkspace();
      await connect(workspaceId, "supermemory");
      const created = await createWorkspaceKnowledgeBase(db, {
        workspaceId,
        name: "Hosted",
        description: undefined,
        backend: supermemory,
      });
      const knowledgeBaseId = created.status === "created" ? created.knowledgeBaseId : "";

      const result = await updateWorkspaceEmbeddingSettings(db, {
        workspaceId,
        knowledgeBaseId,
        next: {
          baseUrl: "https://api.openai.com/v1",
          model: "text-embedding-3-small",
          dimensions: 1536,
          credentialProvider: null,
        },
        confirmReembed: true,
      });

      assert.deepEqual(result, {
        status: "error",
        message: "Supermemory embeds this knowledge base with its own model.",
      });
    });
  },
);
