import { createLogger, thrownFields, type Logger } from "../observability/logger";
import {
  backoffMs,
  defaultAttempts,
  type DeliveredJob,
  type EnqueueOptions,
  type Job,
  type JobHandler,
  type JobKind,
  type JobOutcome,
  type JobQueue,
} from "./types";

/**
 * An in-process `JobQueue`, for tests. Production uses `PostgresJobQueue`.
 *
 * ## Why this exists alongside the Postgres queue
 *
 * The properties worth testing about the job handlers are not properties of Postgres. They
 * are: does the same idempotency key produce one job, does a failed handler retry
 * with backoff and eventually dead-letter, and does the scheduler enqueue once when
 * it fires twice. All three are queue-*semantics* questions, and a fake that
 * implements the semantics tests them faster and more precisely than a real broker —
 * because time is injectable here, so an 8-attempt backoff sequence that would take
 * 20 real minutes runs instantly.
 *
 * Whether the Postgres queue honours the same contract, plus the two things only a
 * shared store can show (a job surviving a restart, and two workers never running one
 * job), is covered against a real database in `postgres-queue.test.ts`.
 *
 * ## The clock
 *
 * `now` and the scheduling of delayed work are injected. A queue that reads
 * `Date.now()` and calls `setTimeout` can only be tested by sleeping, and a test
 * that sleeps for a 45-minute retry interval is a test nobody runs.
 */

export type MemoryQueueOptions = {
  readonly logger?: Logger;
  /** Injected clock. Defaults to the real one. */
  readonly now?: () => number;
  /**
   * Whether to run jobs as they are enqueued.
   *
   * `false` — the default — leaves jobs pending until `drain` is called, so a test
   * can assert on what *would* run without running it. That is what makes the
   * scheduler idempotency test possible: it ticks twice, then counts the queue.
   */
  readonly autoRun?: boolean;
  /** Injects randomness into backoff, so a test sees a deterministic sequence. */
  readonly random?: () => number;
};

/** A job the fake is holding, with everything the queue tracks about it. */
type StoredJob = {
  readonly id: string;
  readonly job: Job;
  readonly idempotencyKey: string | undefined;
  readonly maxAttempts: number;
  attempt: number;
  runAtMs: number;
  state: "pending" | "running" | "completed" | "skipped" | "dead_letter";
  failureReason: string | undefined;
};

/**
 * A mutable `DeliveredJob` under construction.
 *
 * Named so the optional `idempotencyKey` can be assigned only when present, which is the
 * only way to leave a property genuinely absent under `exactOptionalPropertyTypes`. Same
 * pattern as `AppErrorDraft` in `@voxai/core`'s `result.ts`.
 */
type DeliveredJobDraft = {
  -readonly [Key in keyof DeliveredJob]: DeliveredJob[Key];
};

/** A dead-lettered job, as `deadLetters` reports it. */
export type DeadLetter = {
  readonly id: string;
  readonly kind: JobKind;
  readonly attempt: number;
  readonly reason: string;
};

export class MemoryJobQueue implements JobQueue {
  readonly #handlers = new Map<JobKind, JobHandler>();
  readonly #jobs: StoredJob[] = [];
  /** Idempotency key to job id, which is what makes a duplicate enqueue a no-op. */
  readonly #byKey = new Map<string, string>();
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #autoRun: boolean;
  readonly #random: () => number;
  #nextId = 1;
  #closed = false;

  constructor(options: MemoryQueueOptions = {}) {
    this.#logger = options.logger ?? createLogger("error");
    this.#now = options.now ?? (() => Date.now());
    this.#autoRun = options.autoRun ?? false;
    this.#random = options.random ?? Math.random;
  }

  async enqueue(
    job: Job,
    options: EnqueueOptions = {},
  ): Promise<{ readonly id: string; readonly deduplicated: boolean }> {
    if (this.#closed) {
      throw new Error("Cannot enqueue on a closed queue.");
    }

    const key = options.idempotencyKey;
    if (key !== undefined) {
      // Namespaced by kind, matching what a real backend does with per-queue
      // dedupe keys. Without this a campaign id and a call id could collide across
      // kinds and silently swallow one of the two jobs.
      const scoped = `${job.kind}:${key}`;
      const existingId = this.#byKey.get(scoped);
      if (existingId !== undefined) {
        const existing = this.#jobs.find((candidate) => candidate.id === existingId);
        // A key is only live while its job is. Once a job has finished, the same
        // key must be enqueueable again, or a campaign could never be run a second
        // time. `PostgresJobQueue` enforces the same window with a partial unique index, and
        // getting it wrong in either direction is a bug: too long strands the
        // campaign, too short double-dials.
        if (
          existing !== undefined &&
          (existing.state === "pending" || existing.state === "running")
        ) {
          return { id: existingId, deduplicated: true };
        }
        this.#byKey.delete(scoped);
      }
    }

    const id = `job-${this.#nextId}`;
    this.#nextId += 1;

    const stored: StoredJob = {
      id,
      job,
      idempotencyKey: key,
      maxAttempts: options.maxAttempts ?? defaultAttempts[job.kind],
      attempt: 0,
      runAtMs: options.runAt?.getTime() ?? this.#now(),
      state: "pending",
      failureReason: undefined,
    };
    this.#jobs.push(stored);

    if (key !== undefined) {
      this.#byKey.set(`${job.kind}:${key}`, id);
    }

    if (this.#autoRun) {
      await this.drain();
    }

    return { id, deduplicated: false };
  }

  register(kind: JobKind, handler: JobHandler): void {
    this.#handlers.set(kind, handler);
  }

  async start(): Promise<void> {
    // Nothing to start: `drain` is the pump, and a test calls it explicitly.
  }

  async close(): Promise<void> {
    this.#closed = true;
  }

  /**
   * Runs every job whose time has come, until none are left runnable.
   *
   * Sequential rather than parallel, so a test's assertions are deterministic. The
   * loop re-checks from the top each pass because a handler may enqueue more work —
   * the campaign runner enqueues webhook deliveries, and a drain that snapshotted
   * the list first would miss them.
   */
  async drain(): Promise<void> {
    // `no-await-in-loop` is not in force here, and the sequence is the semantics:
    // each job must finish before the next is picked, or the determinism this fake
    // exists to provide is gone.
    for (;;) {
      const next = this.#jobs.find(
        (candidate) => candidate.state === "pending" && candidate.runAtMs <= this.#now(),
      );
      if (next === undefined) return;
      await this.#run(next);
    }
  }

  async #run(stored: StoredJob): Promise<void> {
    const handler = this.#handlers.get(stored.job.kind);
    if (handler === undefined) {
      // A kind with no handler is a wiring bug, not a job failure. Dead-lettered
      // immediately rather than retried, because no number of attempts registers a
      // handler.
      stored.state = "dead_letter";
      stored.failureReason = "no handler registered";
      return;
    }

    stored.state = "running";
    stored.attempt += 1;

    // Assigned rather than spread conditionally, so a job with no key has no
    // `idempotencyKey` property at all — which under `exactOptionalPropertyTypes` is a
    // different type from one holding `undefined`.
    const delivered: DeliveredJobDraft = {
      id: stored.id,
      job: stored.job,
      attempt: stored.attempt,
      maxAttempts: stored.maxAttempts,
    };
    if (stored.idempotencyKey !== undefined) {
      delivered.idempotencyKey = stored.idempotencyKey;
    }

    let outcome: JobOutcome;
    try {
      outcome = await handler(delivered);
    } catch (cause) {
      // A handler that throws rather than returning an outcome is a bug in the
      // handler, but the queue still has to decide something. Treated as a
      // retryable failure: the alternative is losing work over an unhandled
      // rejection, and a genuinely permanent problem exhausts its attempts anyway.
      this.#logger.error("job handler threw", {
        jobKind: stored.job.kind,
        jobId: stored.id,
        attempt: stored.attempt,
        ...thrownFields(cause),
      });
      outcome = { status: "retry", reason: "handler threw" };
    }

    this.#settle(stored, outcome);
  }

  #settle(stored: StoredJob, outcome: JobOutcome): void {
    if (outcome.status === "completed") {
      stored.state = "completed";
      return;
    }
    if (outcome.status === "skipped") {
      stored.state = "skipped";
      stored.failureReason = outcome.reason;
      return;
    }
    if (outcome.status === "dead_letter") {
      stored.state = "dead_letter";
      stored.failureReason = outcome.reason;
      return;
    }
    if (outcome.status === "again") {
      stored.state = "pending";
      stored.attempt = 0;
      stored.failureReason = undefined;
      stored.runAtMs = outcome.runAt.getTime();
      return;
    }

    // Retry, if there are attempts left.
    if (stored.attempt >= stored.maxAttempts) {
      stored.state = "dead_letter";
      stored.failureReason = `${outcome.reason} (attempts exhausted)`;
      return;
    }

    stored.state = "pending";
    stored.failureReason = outcome.reason;
    stored.runAtMs = this.#now() + backoffMs(stored.attempt, this.#random);
  }

  // --- inspection, for tests ------------------------------------------------

  /** Jobs not yet finished, in enqueue order. */
  pending(): readonly { readonly id: string; readonly kind: JobKind; readonly runAtMs: number }[] {
    return this.#jobs
      .filter((job) => job.state === "pending")
      .map((job) => ({ id: job.id, kind: job.job.kind, runAtMs: job.runAtMs }));
  }

  /** Every job ever enqueued, whatever its state. What a dedupe test counts. */
  all(): readonly { readonly id: string; readonly kind: JobKind; readonly state: string }[] {
    return this.#jobs.map((job) => ({ id: job.id, kind: job.job.kind, state: job.state }));
  }

  /** Jobs of one kind, whatever their state. */
  countOf(kind: JobKind): number {
    return this.#jobs.filter((job) => job.job.kind === kind).length;
  }

  deadLetters(): readonly DeadLetter[] {
    return this.#jobs
      .filter((job) => job.state === "dead_letter")
      .map((job) => ({
        id: job.id,
        kind: job.job.kind,
        attempt: job.attempt,
        reason: job.failureReason ?? "unknown",
      }));
  }

  /**
   * The jobs enqueued for one kind, narrowed to that variant.
   *
   * Returns the jobs rather than their payloads, which is what keeps this free of a
   * type assertion. Mapping to payloads here would distribute the union and produce
   * `payloadA | payloadB | ...`, which TypeScript cannot prove equal to a
   * `JobPayload<Kind>` while `Kind` is still generic. Handing back the narrowed jobs
   * defers that one step, to a call site where `Kind` is a literal and the `Extract`
   * resolves — so `queue.jobsOf("campaign.run")[0].payload.campaignId` typechecks.
   */
  jobsOf<Kind extends JobKind>(kind: Kind): readonly Extract<Job, { kind: Kind }>[] {
    const matching: Extract<Job, { kind: Kind }>[] = [];
    for (const stored of this.#jobs) {
      if (isJobOfKind(stored.job, kind)) {
        matching.push(stored.job);
      }
    }
    return matching;
  }
}

/**
 * Narrows a job to one kind.
 *
 * A type predicate rather than an assertion at the call site. `Job` is discriminated on
 * `kind`, but TypeScript only narrows a discriminated union against a *literal* type —
 * comparing against a still-generic `Kind` leaves the union unnarrowed, and the
 * `Extract` in the return type stays deferred. Stating the relationship once here, in a
 * signature the compiler checks for assignability, is better than an `as` in every
 * accessor that needs it.
 */
function isJobOfKind<Kind extends JobKind>(
  job: Job,
  kind: Kind,
): job is Extract<Job, { kind: Kind }> {
  return job.kind === kind;
}
