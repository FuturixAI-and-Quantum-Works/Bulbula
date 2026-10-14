import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { eq } from "drizzle-orm";
import { createWorkspaceKnowledgeBase, deleteWorkspaceSource } from "./knowledge-mutations";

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
      createWorkspaceKnowledgeBase(db, { workspaceId, name, description: undefined });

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
  },
);
