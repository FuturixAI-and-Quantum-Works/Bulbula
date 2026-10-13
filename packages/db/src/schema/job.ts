import type { JsonValue } from "@voxai/core";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * The worker's job queue.
 *
 * A plain table claimed with `SELECT ... FOR UPDATE SKIP LOCKED`, so jobs survive a
 * restart and every worker process, plus the scheduler cron, shares one queue. The
 * semantics (deduplication, retry with backoff, dead-lettering) live in
 * `apps/worker/src/queue/postgres-queue.ts`; this file only holds the shape.
 *
 * ## Leases rather than open transactions
 *
 * A campaign run holds its job for minutes. Holding a transaction open for that long
 * would pin a pooled connection, which PgBouncer in transaction mode does not allow.
 * So a claim is one short statement that flips the row to `running` and stamps
 * `locked_until`, and the worker extends that lease while the handler runs. A worker
 * that dies stops extending it, and once it lapses any other worker reclaims the job.
 *
 * ## No workspace foreign key
 *
 * `usage.rollup` covers every workspace at once, so `workspaceId` lives in the payload
 * rather than in a column. The payload is validated again when it is read back.
 */

/** Every state a job can be in. `pending` and `running` are the live ones. */
export const jobStates = ["pending", "running", "completed", "skipped", "dead_letter"] as const;
export type JobState = (typeof jobStates)[number];

export const job = pgTable(
  "job",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** One of the worker's `jobKinds`. Text rather than an enum, so a new kind needs no migration. */
    kind: text("kind").notNull(),
    payload: jsonb("payload").$type<JsonValue>().notNull(),

    /**
     * Deduplication key, scoped per kind. Unique only among live jobs (see the partial
     * index below), so a finished campaign run can be enqueued again under the same key.
     */
    idempotencyKey: text("idempotency_key"),

    state: text("state").$type<JobState>().notNull().default("pending"),

    /** Deliveries so far. Incremented when a worker claims the job. */
    attempt: integer("attempt").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull(),

    /** Earliest time the job may run. Moved forward by a retry's backoff. */
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),

    /** When the current claim lapses. Only meaningful while `running`. */
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /**
     * Identifies one claim. A worker settles a job only while this still matches, so a
     * worker whose lease lapsed cannot overwrite the result of the worker that took over.
     */
    lockToken: uuid("lock_token"),

    /** Why the last attempt failed, or why the job was skipped or dead-lettered. */
    lastError: text("last_error"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "job_state_check",
      sql`${table.state} in ('pending', 'running', 'completed', 'skipped', 'dead_letter')`,
    ),
    // The deduplication guarantee. Two enqueues with the same key while a job is live
    // collapse into one row, enforced by Postgres rather than by a check-then-insert
    // that two scheduler ticks could both pass.
    uniqueIndex("job_live_idempotency_key")
      .on(table.kind, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null and ${table.state} in ('pending', 'running')`),
    // The claim query: due pending jobs in run order.
    index("job_pending_run_at_idx")
      .on(table.runAt)
      .where(sql`${table.state} = 'pending'`),
    // The other half of the claim query: running jobs whose lease has lapsed.
    index("job_running_locked_until_idx")
      .on(table.lockedUntil)
      .where(sql`${table.state} = 'running'`),
    // Pruning finished jobs.
    index("job_finished_at_idx")
      .on(table.finishedAt)
      .where(sql`${table.finishedAt} is not null`),
  ],
);
