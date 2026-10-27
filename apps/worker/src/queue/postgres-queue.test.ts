import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { closeDb, getDb, schema, type Database } from "@voxai/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { PostgresJobQueue } from "./postgres-queue";
import type { Job, JobHandler, JobOutcome } from "./types";

/**
 * The Postgres queue against a real database.
 *
 * The two properties the in-memory queue could never have are the reason this exists:
 * a job enqueued by one process is run by another after a restart, and two workers
 * polling the same table never both run one job.
 *
 * Needs `TEST_DATABASE_URL` pointing at a disposable database. The suite applies the
 * migrations itself and empties the `job` table between tests, so never point it at a
 * database whose jobs matter. Skipped locally when the variable is unset; CI provides a
 * Postgres service and fails rather than skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl === undefined && process.env.CI !== undefined) {
  throw new Error("TEST_DATABASE_URL must be set in CI so the Postgres queue tests run.");
}

const migrationsFolder = fileURLToPath(
  new URL("../../../../packages/db/migrations", import.meta.url),
);

// Real v4 ids: the payload is validated again when a worker reads it back, and Zod's
// `uuid()` rejects look-alikes such as `1111...` that carry no valid variant nibble.
const workspaceId = randomUUID();

const campaignJob = (campaignId: string): Job => ({
  kind: "campaign.run",
  payload: { workspaceId, campaignId },
});

/** A distinct valid uuid per index, so 30 jobs carry 30 different campaign ids. */
const campaignId = (index: number): string =>
  `22222222-2222-4222-8222-${index.toString().padStart(12, "0")}`;

/** Polls until `check` passes, so a test waits for the worker instead of sleeping blind. */
async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail(`condition not met within ${timeoutMs}ms`);
}

describe(
  "PostgresJobQueue",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;
    const queues: PostgresJobQueue[] = [];

    /** A queue that polls fast, closed automatically after each test. */
    const createQueue = (
      options: { readonly leaseMs?: number; readonly concurrency?: number } = {},
    ) => {
      const queue = new PostgresJobQueue({
        db,
        pollIntervalMs: 10,
        leaseMs: options.leaseMs ?? 60_000,
        concurrency: options.concurrency ?? 4,
        random: () => 0.5,
      });
      queues.push(queue);
      return queue;
    };

    const jobRows = () => db.select().from(schema.job);

    before(async () => {
      // `getDb` reads DATABASE_URL, so the test database has to be in place before the
      // first call. The suite owns this process's environment.
      process.env.DATABASE_URL = testDatabaseUrl;
      db = getDb();
      await migrate(db, { migrationsFolder });
    });

    beforeEach(async () => {
      await Promise.all(queues.splice(0).map((queue) => queue.close()));
      await db.delete(schema.job);
    });

    after(async () => {
      await Promise.all(queues.splice(0).map((queue) => queue.close()));
      await closeDb();
    });

    it("runs a job enqueued before a restart in the process that starts after it", async () => {
      // The scheduler cron enqueues and exits. On main this job lived in the cron's own
      // memory and vanished with it.
      const scheduler = createQueue();
      const { id } = await scheduler.enqueue(campaignJob(campaignId(1)));
      await scheduler.close();

      const restarted = createQueue();
      const seen: string[] = [];
      restarted.register("campaign.run", async (delivered) => {
        seen.push(delivered.id);
        return { status: "completed" };
      });
      await restarted.start();

      await waitFor(async () => (await jobRows())[0]?.state === "completed");
      assert.deepEqual(seen, [id]);
    });

    it("picks up a job whose worker died mid-run once its lease lapses", async () => {
      const { id } = await createQueue().enqueue(campaignJob(campaignId(1)));
      // The state a worker leaves behind when it is killed during a handler: running, with
      // a lease nobody is extending any more.
      await db
        .update(schema.job)
        .set({
          state: "running",
          attempt: 1,
          lockToken: sql`gen_random_uuid()`,
          lockedUntil: sql`now() - interval '1 second'`,
        })
        .where(eq(schema.job.id, id));

      const survivor = createQueue();
      const attempts: number[] = [];
      survivor.register("campaign.run", async (delivered) => {
        attempts.push(delivered.attempt);
        return { status: "completed" };
      });
      await survivor.start();

      await waitFor(async () => (await jobRows())[0]?.state === "completed");
      assert.deepEqual(attempts, [2], "the reclaimed job should run once, as its second attempt");
    });

    it("does not reclaim a job while its worker is still extending the lease", async () => {
      // A lease shorter than the handler. The heartbeat has to keep it alive, or a second
      // worker would start the same campaign run while the first is still dialling.
      const first = createQueue({ leaseMs: 150 });
      const second = createQueue({ leaseMs: 150 });
      let runs = 0;
      const slowHandler: JobHandler = async () => {
        runs += 1;
        await delay(600);
        return { status: "completed" };
      };
      first.register("campaign.run", slowHandler);
      second.register("campaign.run", slowHandler);

      await first.enqueue(campaignJob(campaignId(1)));
      await first.start();
      await waitFor(async () => runs === 1);
      await second.start();

      await waitFor(async () => (await jobRows())[0]?.state === "completed");
      assert.equal(runs, 1);
    });

    it("never runs one job in two workers", async () => {
      const jobCount = 30;
      for (let index = 0; index < jobCount; index += 1) {
        await createQueue().enqueue(campaignJob(campaignId(index)));
      }

      const runsById = new Map<string, number>();
      const handler: JobHandler = async (delivered) => {
        runsById.set(delivered.id, (runsById.get(delivered.id) ?? 0) + 1);
        await delay(10);
        return { status: "completed" };
      };
      const workers = [createQueue(), createQueue(), createQueue()];
      for (const worker of workers) worker.register("campaign.run", handler);
      await Promise.all(workers.map((worker) => worker.start()));

      await waitFor(async () => (await jobRows()).every((row) => row.state === "completed"));

      assert.equal(runsById.size, jobCount);
      for (const [id, runs] of runsById) {
        assert.equal(runs, 1, `job ${id} ran ${runs} times`);
      }
    });

    it("collapses concurrent enqueues with the same key into one job", async () => {
      // Two overlapping scheduler ticks noticing the same due campaign. The partial unique
      // index decides, not a check-then-insert both ticks could pass.
      const queue = createQueue();
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          queue.enqueue(campaignJob(campaignId(1)), { idempotencyKey: "campaign-run:c1" }),
        ),
      );

      assert.equal(new Set(results.map((result) => result.id)).size, 1);
      assert.equal(results.filter((result) => !result.deduplicated).length, 1);
      assert.equal((await jobRows()).length, 1);
    });

    it("frees an idempotency key once its job has finished", async () => {
      const queue = createQueue();
      queue.register("campaign.run", async () => ({ status: "completed" }));
      const first = await queue.enqueue(campaignJob(campaignId(1)), { idempotencyKey: "k" });
      await queue.start();
      await waitFor(async () => (await jobRows())[0]?.state === "completed");

      const second = await queue.enqueue(campaignJob(campaignId(1)), { idempotencyKey: "k" });
      assert.equal(second.deduplicated, false);
      assert.notEqual(second.id, first.id);
    });

    it("keeps the same key separate across kinds", async () => {
      const queue = createQueue();
      await queue.enqueue(campaignJob(campaignId(1)), { idempotencyKey: "shared" });
      const rollup = await queue.enqueue(
        { kind: "usage.rollup", payload: { day: "2026-08-26" } },
        { idempotencyKey: "shared" },
      );
      assert.equal(rollup.deduplicated, false);
      assert.equal((await jobRows()).length, 2);
    });

    it("schedules a retry with backoff, then dead-letters at the attempt ceiling", async () => {
      const queue = createQueue();
      queue.register("campaign.run", async () => ({
        status: "retry",
        reason: "engine unreachable",
      }));
      const { id } = await queue.enqueue(campaignJob(campaignId(1)), { maxAttempts: 2 });
      await queue.start();

      // First attempt fails: back to pending, due after the attempt-1 backoff (3.75s at the
      // pinned jitter), with the reason kept.
      await waitFor(async () => (await jobRows())[0]?.attempt === 1);
      await waitFor(async () => (await jobRows())[0]?.state === "pending");
      const [retrying] = await db
        .select({
          lastError: schema.job.lastError,
          dueInMs: sql<number>`extract(epoch from (${schema.job.runAt} - now())) * 1000`,
        })
        .from(schema.job)
        .where(eq(schema.job.id, id));
      assert.equal(retrying?.lastError, "engine unreachable");
      assert.ok(Number(retrying?.dueInMs) > 2_000, "the retry was not delayed by its backoff");

      // Make it due now rather than waiting out the backoff.
      await db
        .update(schema.job)
        .set({ runAt: sql`now()` })
        .where(eq(schema.job.id, id));
      await waitFor(async () => (await jobRows())[0]?.state === "dead_letter");
      const [dead] = await jobRows();
      assert.equal(dead?.attempt, 2);
      assert.match(dead?.lastError ?? "", /attempts exhausted/);
    });

    it("runs a job again under the same key when its handler asks to", async () => {
      // A campaign runner asking for another pass. Enqueueing a successor from inside
      // the handler collapsed into the running job and was lost.
      const queue = createQueue();
      let runs = 0;
      queue.register("campaign.run", async (): Promise<JobOutcome> => {
        runs += 1;
        return runs < 2
          ? { status: "again", runAt: new Date(Date.now() + 100) }
          : { status: "completed" };
      });
      const { id } = await queue.enqueue(campaignJob(campaignId(1)), {
        idempotencyKey: "campaign-run:c1",
      });
      await queue.start();

      await waitFor(async () => (await jobRows())[0]?.state === "completed");
      assert.equal(runs, 2);
      const rows = await jobRows();
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.id, id);
      assert.equal(rows[0]?.attempt, 1, "running again counted as a failed attempt");
    });

    it("does not run a delayed job before its time", async () => {
      const queue = createQueue();
      let runs = 0;
      queue.register("campaign.run", async () => {
        runs += 1;
        return { status: "completed" };
      });
      await queue.enqueue(campaignJob(campaignId(1)), { runAt: new Date(Date.now() + 3_600_000) });
      await queue.start();
      await delay(200);

      assert.equal(runs, 0);
      assert.equal((await jobRows())[0]?.state, "pending");
    });

    it("dead-letters a payload that no longer validates instead of retrying it", async () => {
      // A job written by an older release with a different payload shape.
      await db.insert(schema.job).values({
        kind: "campaign.run",
        payload: { campaign: "renamed field" },
        maxAttempts: 3,
      });
      const queue = createQueue();
      queue.register("campaign.run", async () => ({ status: "completed" }));
      await queue.start();

      await waitFor(async () => (await jobRows())[0]?.state === "dead_letter");
      assert.equal((await jobRows())[0]?.lastError, "payload failed validation");
    });
  },
);
