import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { defaultAttempts, type Job } from "@voxai/core";
import { and, eq, inArray, like } from "drizzle-orm";
import { closeDb, type Database } from "./client";
import { enqueueJob } from "./jobs";
import * as schema from "./schema";
import { prepareTestDatabase } from "./testing";

/**
 * The one job insert against a real database.
 *
 * Deduplication is a partial unique index and rollback is a transaction, so only Postgres
 * can show either. Runs in this package's own database. Turbo runs package tests at once,
 * so the suite deletes only the `usage.rollup` rows it created, never the whole table.
 * Skipped locally when `TEST_DATABASE_URL` is unset; CI fails rather than skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl === undefined && process.env.CI !== undefined) {
  throw new Error("TEST_DATABASE_URL must be set in CI so the job enqueue tests run.");
}

const KEY_PREFIX = "jobs-test:";

const rollup: Job = { kind: "usage.rollup", payload: { day: "2026-01-01" } };

describe(
  "enqueueJob",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;
    const unkeyedIds: string[] = [];

    before(async () => {
      const prepared = await prepareTestDatabase("db");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await db
        .delete(schema.job)
        .where(
          and(
            eq(schema.job.kind, "usage.rollup"),
            like(schema.job.idempotencyKey, `${KEY_PREFIX}%`),
          ),
        );
      if (unkeyedIds.length > 0) {
        await db
          .delete(schema.job)
          .where(and(eq(schema.job.kind, "usage.rollup"), inArray(schema.job.id, unkeyedIds)));
      }
      await closeDb();
    });

    const freshKey = () => `${KEY_PREFIX}${randomUUID()}`;

    it("gives one job for two enqueues with the same key", async () => {
      const idempotencyKey = freshKey();

      const first = await enqueueJob(db, rollup, { idempotencyKey });
      const second = await enqueueJob(db, rollup, { idempotencyKey });

      assert.equal(first.deduplicated, false);
      assert.deepEqual(second, { id: first.id, deduplicated: true });
      const rows = await db
        .select({ id: schema.job.id })
        .from(schema.job)
        .where(eq(schema.job.idempotencyKey, idempotencyKey));
      assert.equal(rows.length, 1);
    });

    it("leaves no job when the enqueuing transaction rolls back", async () => {
      const idempotencyKey = freshKey();

      await assert.rejects(
        db.transaction(async (tx) => {
          await enqueueJob(tx, rollup, { idempotencyKey });
          throw new Error("rolled back on purpose");
        }),
        /rolled back on purpose/,
      );

      const rows = await db
        .select({ id: schema.job.id })
        .from(schema.job)
        .where(eq(schema.job.idempotencyKey, idempotencyKey));
      assert.equal(rows.length, 0);
    });

    it("gives two jobs for two enqueues without a key", async () => {
      const first = await enqueueJob(db, rollup);
      const second = await enqueueJob(db, rollup);
      unkeyedIds.push(first.id, second.id);

      assert.notEqual(first.id, second.id);
      assert.equal(first.deduplicated, false);
      assert.equal(second.deduplicated, false);
    });

    it("defaults the attempt ceiling to the kind's", async () => {
      const { id } = await enqueueJob(db, rollup, { idempotencyKey: freshKey() });

      const [row] = await db
        .select({ maxAttempts: schema.job.maxAttempts })
        .from(schema.job)
        .where(eq(schema.job.id, id));
      assert.equal(row?.maxAttempts, defaultAttempts["usage.rollup"]);
    });
  },
);
