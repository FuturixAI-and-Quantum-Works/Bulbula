import type { JsonValue } from "@voxai/core";
import { schema, type Database } from "@voxai/db";
import { and, eq, inArray, lt, lte, or, sql } from "drizzle-orm";
import { createLogger, thrownFields, type Logger } from "../observability/logger";
import {
  backoffMs,
  defaultAttempts,
  parseJob,
  type DeliveredJob,
  type EnqueueOptions,
  type Job,
  type JobHandler,
  type JobKind,
  type JobOutcome,
  type JobQueue,
} from "./types";

/**
 * The production `JobQueue`: a Postgres table claimed with `FOR UPDATE SKIP LOCKED`.
 *
 * Jobs are rows in `job` (see `packages/db/src/schema/job.ts`), so they survive a
 * restart, and every process that can reach the database shares them. The scheduler
 * cron enqueues and exits; the worker claims and runs.
 *
 * ## How a job moves
 *
 * - **Enqueue** inserts a `pending` row. A partial unique index on
 *   `(kind, idempotency_key)` over live rows makes a duplicate enqueue a no-op that
 *   returns the existing job's id, the same window `MemoryJobQueue` implements.
 * - **Claim** is one statement: lock up to N due rows with `SKIP LOCKED`, flip them to
 *   `running`, bump `attempt`, and stamp a lease. Two workers polling at once lock
 *   disjoint rows, so a job is never handed to both.
 * - **Run** calls the handler while a heartbeat extends the lease. A worker that dies
 *   stops extending it, and once it lapses another worker reclaims the job. That is the
 *   at-least-once half of the contract, and why handlers stay idempotent.
 * - **Settle** writes the outcome only while the claim's `lock_token` still matches,
 *   so a worker that lost its lease cannot overwrite the result of the one that took
 *   the job over.
 *
 * Times come from the database's `now()` rather than this process's clock, so workers
 * on different hosts agree on when a job is due and when a lease has lapsed.
 */

export type PostgresQueueOptions = {
  readonly db: Database;
  readonly logger?: Logger;
  /** Jobs this process runs at once. `WORKER_CONCURRENCY`. */
  readonly concurrency?: number;
  /** How long an idle worker waits before polling again. */
  readonly pollIntervalMs?: number;
  /**
   * How long a claim lasts without a heartbeat. Also how long a crashed worker's job
   * waits before another worker picks it up.
   */
  readonly leaseMs?: number;
  /** Injects randomness into backoff, so a test sees a deterministic sequence. */
  readonly random?: () => number;
};

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_LEASE_MS = 5 * 60_000;

/** How often the worker deletes old finished jobs. */
const PRUNE_INTERVAL_MS = 60 * 60_000;
/** Finished jobs are kept this long, so a recent run can still be inspected. */
const COMPLETED_RETENTION_DAYS = 7;
/** Dead letters are kept longer, since they are the ones someone needs to look at. */
const DEAD_LETTER_RETENTION_DAYS = 30;
/** Rows deleted per prune statement, so one prune never holds a long lock. */
const PRUNE_BATCH = 1_000;

const liveStates = ["pending", "running"] as const;

type JobRow = typeof schema.job.$inferSelect;

/**
 * A mutable `DeliveredJob` under construction, so `idempotencyKey` can be left absent.
 * Same pattern as `MemoryJobQueue`.
 */
type DeliveredJobDraft = {
  -readonly [Key in keyof DeliveredJob]: DeliveredJob[Key];
};

/**
 * A payload as the JSON object the `payload` column holds.
 *
 * Every payload field is a string, but an optional one (`usage.rollup`'s `workspaceId`)
 * types as possibly `undefined`, which JSON cannot hold. Copying only the present
 * fields gives the column its type without an assertion.
 */
function payloadJson(payload: Job["payload"]): JsonValue {
  const json: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value !== undefined) json[key] = value;
  }
  return json;
}

export class PostgresJobQueue implements JobQueue {
  readonly #db: Database;
  readonly #logger: Logger;
  readonly #concurrency: number;
  readonly #pollIntervalMs: number;
  readonly #leaseMs: number;
  readonly #random: () => number;
  readonly #handlers = new Map<JobKind, JobHandler>();
  readonly #inFlight = new Set<Promise<void>>();

  #closed = false;
  #polling = false;
  #loop: Promise<void> | undefined;
  #wake: (() => void) | undefined;
  #lastPrunedAtMs = 0;

  constructor(options: PostgresQueueOptions) {
    this.#db = options.db;
    this.#logger = options.logger ?? createLogger("error");
    this.#concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    this.#pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.#leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    this.#random = options.random ?? Math.random;
  }

  async enqueue(
    job: Job,
    options: EnqueueOptions = {},
  ): Promise<{ readonly id: string; readonly deduplicated: boolean }> {
    if (this.#closed) {
      throw new Error("Cannot enqueue on a closed queue.");
    }

    const key = options.idempotencyKey ?? null;
    const values = {
      kind: job.kind,
      payload: payloadJson(job.payload),
      idempotencyKey: key,
      maxAttempts: options.maxAttempts ?? defaultAttempts[job.kind],
      runAt: options.runAt ?? sql`now()`,
    };

    // Two passes at most. The second covers the narrow race where the live job holding
    // the key finishes between the insert that conflicted with it and the select that
    // looks it up, which frees the key for a fresh job.
    for (let pass = 0; pass < 2; pass += 1) {
      const [inserted] = await this.#db
        .insert(schema.job)
        .values(values)
        .onConflictDoNothing({
          target: [schema.job.kind, schema.job.idempotencyKey],
          where: sql`${schema.job.idempotencyKey} is not null and ${schema.job.state} in ('pending', 'running')`,
        })
        .returning({ id: schema.job.id });
      if (inserted !== undefined) {
        this.#wake?.();
        return { id: inserted.id, deduplicated: false };
      }
      if (key === null) {
        // Nothing but the idempotency index can conflict, and it excludes null keys.
        throw new Error("Job insert conflicted without an idempotency key.");
      }

      const [existing] = await this.#db
        .select({ id: schema.job.id })
        .from(schema.job)
        .where(
          and(
            eq(schema.job.kind, job.kind),
            eq(schema.job.idempotencyKey, key),
            inArray(schema.job.state, [...liveStates]),
          ),
        )
        .limit(1);
      if (existing !== undefined) {
        return { id: existing.id, deduplicated: true };
      }
    }

    throw new Error(`Could not enqueue ${job.kind}: its idempotency key kept changing hands.`);
  }

  register(kind: JobKind, handler: JobHandler): void {
    this.#handlers.set(kind, handler);
  }

  async start(): Promise<void> {
    if (this.#polling || this.#closed) return;
    this.#polling = true;
    this.#loop = this.#pollLoop();
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#polling = false;
    this.#wake?.();
    await this.#loop;
    // Draining: in-flight jobs finish and settle before the pool is closed after us.
    await Promise.all(this.#inFlight);
  }

  // --- the worker loop ------------------------------------------------------

  async #pollLoop(): Promise<void> {
    while (this.#polling) {
      const free = this.#concurrency - this.#inFlight.size;
      let claimed = 0;
      if (free > 0) {
        try {
          const rows = await this.#claim(free);
          claimed = rows.length;
          for (const row of rows) this.#track(this.#process(row));
        } catch (cause) {
          // A database blip. Logged and retried on the next poll rather than ending the
          // loop, which would leave a live process that never runs another job.
          this.#logger.error("claiming jobs failed", thrownFields(cause));
        }
      }

      await this.#pruneIfDue();

      // Poll again straight away while there is both work and room for it. Otherwise
      // wait, but wake early when a job finishes, a job is enqueued here, or `close`.
      if (!this.#polling) break;
      if (claimed === 0 || this.#inFlight.size >= this.#concurrency) {
        await this.#sleep(this.#pollIntervalMs);
      }
    }
  }

  #track(running: Promise<void>): void {
    this.#inFlight.add(running);
    void running.finally(() => {
      this.#inFlight.delete(running);
      this.#wake?.();
    });
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      const wake = (): void => done();
      this.#wake = wake;
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
    });
  }

  /**
   * Claims up to `limit` jobs: due pending ones, plus running ones whose lease lapsed.
   *
   * One `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)`, so the claim is
   * atomic and short. `SKIP LOCKED` is what keeps two workers apart: each skips rows the
   * other has locked rather than waiting on them, and a row that another worker already
   * flipped to `running` no longer matches when its lock is released.
   */
  async #claim(limit: number): Promise<JobRow[]> {
    const job = schema.job;
    const claimable = this.#db
      .select({ id: job.id })
      .from(job)
      .where(
        or(
          and(eq(job.state, "pending"), lte(job.runAt, sql`now()`)),
          and(eq(job.state, "running"), lt(job.lockedUntil, sql`now()`)),
        ),
      )
      .orderBy(job.runAt)
      .limit(limit)
      .for("update", { skipLocked: true });

    return this.#db
      .update(job)
      .set({
        state: "running",
        attempt: sql`${job.attempt} + 1`,
        lockedUntil: this.#leaseExpiry(),
        lockToken: sql`gen_random_uuid()`,
        updatedAt: sql`now()`,
      })
      .where(inArray(job.id, claimable))
      .returning();
  }

  #leaseExpiry() {
    return sql`now() + ${this.#leaseMs} * interval '1 millisecond'`;
  }

  async #process(row: JobRow): Promise<void> {
    const token = row.lockToken;
    if (token === null) return;

    if (row.attempt > row.maxAttempts) {
      // Only reachable by reclaiming a job whose worker died on its last attempt.
      await this.#settle(row, token, {
        status: "dead_letter",
        reason: "worker stopped during the final attempt (attempts exhausted)",
      });
      return;
    }

    const job = parseJob(row.kind, row.payload);
    if (job === null) {
      // Written by an older release with a different payload shape. No retry fixes it.
      await this.#settle(row, token, {
        status: "dead_letter",
        reason: "payload failed validation",
      });
      return;
    }

    const handler = this.#handlers.get(job.kind);
    if (handler === undefined) {
      await this.#settle(row, token, { status: "dead_letter", reason: "no handler registered" });
      return;
    }

    // Assigned rather than spread conditionally, so a job with no key has no
    // `idempotencyKey` property at all.
    const delivered: DeliveredJobDraft = {
      id: row.id,
      job,
      attempt: row.attempt,
      maxAttempts: row.maxAttempts,
    };
    if (row.idempotencyKey !== null) {
      delivered.idempotencyKey = row.idempotencyKey;
    }

    const heartbeat = setInterval(
      () => {
        void this.#extendLease(row, token);
      },
      Math.max(1, Math.floor(this.#leaseMs / 3)),
    );

    let outcome: JobOutcome;
    try {
      outcome = await handler(delivered);
    } catch (cause) {
      // Same rule as the in-memory queue: a throwing handler is retried rather than
      // dropped, and a permanent problem exhausts its attempts anyway.
      this.#logger.error("job handler threw", {
        jobKind: job.kind,
        jobId: row.id,
        attempt: row.attempt,
        ...thrownFields(cause),
      });
      outcome = { status: "retry", reason: "handler threw" };
    } finally {
      clearInterval(heartbeat);
    }

    await this.#settle(row, token, outcome);
  }

  async #extendLease(row: JobRow, token: string): Promise<void> {
    try {
      const extended = await this.#db
        .update(schema.job)
        .set({ lockedUntil: this.#leaseExpiry(), updatedAt: sql`now()` })
        .where(this.#ownedBy(row.id, token))
        .returning({ id: schema.job.id });
      if (extended.length === 0) {
        this.#logger.warn("job lease was lost to another worker", {
          jobKind: row.kind,
          jobId: row.id,
        });
      }
    } catch (cause) {
      this.#logger.error("extending a job lease failed", { jobId: row.id, ...thrownFields(cause) });
    }
  }

  #ownedBy(id: string, token: string) {
    return and(
      eq(schema.job.id, id),
      eq(schema.job.lockToken, token),
      eq(schema.job.state, "running"),
    );
  }

  async #settle(row: JobRow, token: string, outcome: JobOutcome): Promise<void> {
    const released = { lockedUntil: null, lockToken: null, updatedAt: sql`now()` };
    const finished = { ...released, finishedAt: sql`now()` };

    let update;
    if (outcome.status === "completed") {
      update = { ...finished, state: "completed" as const, lastError: null };
    } else if (outcome.status === "skipped") {
      update = { ...finished, state: "skipped" as const, lastError: outcome.reason };
    } else if (outcome.status === "dead_letter") {
      update = { ...finished, state: "dead_letter" as const, lastError: outcome.reason };
    } else if (row.attempt >= row.maxAttempts) {
      update = {
        ...finished,
        state: "dead_letter" as const,
        lastError: `${outcome.reason} (attempts exhausted)`,
      };
    } else {
      const delayMs = backoffMs(row.attempt, this.#random);
      update = {
        ...released,
        state: "pending" as const,
        lastError: outcome.reason,
        runAt: sql`now() + ${delayMs} * interval '1 millisecond'`,
      };
    }

    try {
      const settled = await this.#db
        .update(schema.job)
        .set(update)
        .where(this.#ownedBy(row.id, token))
        .returning({ id: schema.job.id });
      if (settled.length === 0) {
        // Our lease lapsed and another worker took the job. Its result wins.
        this.#logger.warn("job finished after its lease was lost; result discarded", {
          jobKind: row.kind,
          jobId: row.id,
          outcome: outcome.status,
        });
      }
    } catch (cause) {
      // The job stays `running` until its lease lapses, then another worker retries it.
      this.#logger.error("recording a job outcome failed", {
        jobKind: row.kind,
        jobId: row.id,
        ...thrownFields(cause),
      });
    }
  }

  /** Deletes old finished jobs, at most once per `PRUNE_INTERVAL_MS` per process. */
  async #pruneIfDue(): Promise<void> {
    const nowMs = Date.now();
    if (nowMs - this.#lastPrunedAtMs < PRUNE_INTERVAL_MS) return;
    this.#lastPrunedAtMs = nowMs;

    const job = schema.job;
    const expired = this.#db
      .select({ id: job.id })
      .from(job)
      .where(
        or(
          and(
            inArray(job.state, ["completed", "skipped"]),
            lt(job.finishedAt, sql`now() - ${COMPLETED_RETENTION_DAYS} * interval '1 day'`),
          ),
          and(
            eq(job.state, "dead_letter"),
            lt(job.finishedAt, sql`now() - ${DEAD_LETTER_RETENTION_DAYS} * interval '1 day'`),
          ),
        ),
      )
      .limit(PRUNE_BATCH);

    try {
      await this.#db.delete(job).where(inArray(job.id, expired));
    } catch (cause) {
      this.#logger.error("pruning finished jobs failed", thrownFields(cause));
    }
  }
}
