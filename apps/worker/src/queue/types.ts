import type { JsonValue } from "@voxai/core";
import { z } from "zod";

/**
 * The job contract, and the queue interface every backend implements.
 *
 * ## Queue choice: a Postgres table
 *
 * Production runs `PostgresJobQueue` (`postgres-queue.ts`): jobs are rows in the `job`
 * table, claimed with `SELECT ... FOR UPDATE SKIP LOCKED` and held by a lease that the
 * worker extends while a handler runs. A self-hoster needs nothing beyond the Postgres
 * they already run for the app, jobs survive a restart, and the scheduler cron and every
 * worker share one queue.
 *
 * An earlier version of this file chose Redis and never implemented it, so both
 * processes ran a private in-memory queue. pg-boss and graphile-worker were weighed
 * against the in-repo table (both MIT, so licence was not the decider):
 *
 * - **graphile-worker** relies on `LISTEN/NOTIFY` and session-level connections, which
 *   PgBouncer in transaction mode (Render's pooling) does not support, and it manages
 *   its own schema outside our Drizzle migrations.
 * - **pg-boss** works through a pooler, but brings its own schema and migrations, its
 *   own retry and backoff model, and a deduplication window that would have to be
 *   mapped onto the one below rather than being it.
 * - **The table** is about 400 lines, lives in our migrations, keeps `backoffMs`, the
 *   per-kind attempt ceilings and the live-job deduplication window exactly as they
 *   were, and every statement is short enough for a transaction pooler.
 *
 * `MemoryJobQueue` stays as the in-process test double for the same interface. The
 * queue is still not the source of truth: every job is reconstructible from database
 * state, and the five-minute scheduler is the reconciler that re-enqueues anything a
 * bug drops.
 */

/**
 * The job kinds this service runs.
 *
 * A closed set, because the queue router maps each to a handler and an unrecognised
 * kind must be a compile error rather than a job that dead-letters at 3am.
 */
export const jobKinds = [
  /** Walk a campaign's contacts and place calls. Long-running, resumable. */
  "campaign.run",
  /** Fetch, chunk, and embed one knowledge source. */
  "knowledge.ingest",
  /** Download a finished call's recording into object storage. Time-sensitive. */
  "recording.fetch",
  /** POST a call result to a customer's endpoint, signed. */
  "webhook.deliver",
  /** Aggregate a day's calls into `dailyUsage` counts and durations. */
  "usage.rollup",
] as const;

export const jobKindSchema = z.enum(jobKinds);
export type JobKind = z.infer<typeof jobKindSchema>;

// ------------------------------------------------------------------ payloads

/**
 * Every payload carries `workspaceId`.
 *
 * Not for convenience: it is what lets a handler scope its queries without a lookup,
 * and it means a handler physically cannot write a query with no tenant filter
 * because the filter's value is right there in its argument. A payload without it
 * would have to resolve the tenant from the record it was handed, and a bug in that
 * resolution is a cross-tenant leak.
 */
const workspaceScoped = z.object({ workspaceId: z.string().uuid() });

export const campaignRunPayloadSchema = workspaceScoped.extend({
  campaignId: z.string().uuid(),
});

export const knowledgeIngestPayloadSchema = workspaceScoped.extend({
  knowledgeBaseId: z.string().uuid(),
  sourceId: z.string().uuid(),
});

export const recordingFetchPayloadSchema = workspaceScoped.extend({
  callId: z.string().uuid(),
  /**
   * The provider's URL. Carried on the job rather than re-read from the call row
   * because providers delete recordings after a retention window, and a job that
   * has to look the URL up again is one more thing that can be `null` by the time
   * it runs.
   */
  recordingUrl: z.string().url(),
});

export const webhookDeliverPayloadSchema = workspaceScoped.extend({
  callId: z.string().uuid(),
  endpointUrl: z.string().url(),
  /**
   * Which event this delivery is for. Part of the idempotency key, so a call that
   * produces both a `call.completed` and a later `call.analyzed` delivers twice
   * without either being mistaken for a duplicate of the other.
   */
  event: z.string().min(1).max(100),
});

export const usageRollupPayloadSchema = z.object({
  /**
   * The UTC day to roll up, as `YYYY-MM-DD`.
   *
   * A string rather than a `Date` because it *is* the idempotency key, and a date
   * serialised through JSON and back is a different value depending on the
   * timezone the deserialiser ran in. A day string cannot drift.
   */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD."),
  /**
   * Absent means every workspace with activity that day, which is what the
   * scheduler enqueues. Present is for a manual backfill of one tenant.
   */
  workspaceId: z.string().uuid().optional(),
});

/**
 * A job, discriminated on `kind`.
 *
 * Declared as a union of Zod schemas rather than a mapped type so `parseJob` below
 * can validate an untrusted payload off the wire and hand back a narrowed value in
 * one step. A job read back from the `job` table was serialised by a previous deploy, and
 * that is an external payload like any other.
 */
export const jobSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("campaign.run"), payload: campaignRunPayloadSchema }),
  z.object({ kind: z.literal("knowledge.ingest"), payload: knowledgeIngestPayloadSchema }),
  z.object({ kind: z.literal("recording.fetch"), payload: recordingFetchPayloadSchema }),
  z.object({ kind: z.literal("webhook.deliver"), payload: webhookDeliverPayloadSchema }),
  z.object({ kind: z.literal("usage.rollup"), payload: usageRollupPayloadSchema }),
]);

export type Job = z.infer<typeof jobSchema>;
export type JobPayload<Kind extends JobKind> = Extract<Job, { kind: Kind }>["payload"];

// ------------------------------------------------------------------- options

export type EnqueueOptions = {
  /**
   * Deduplication key. Two enqueues with the same key produce **one** job.
   *
   * The single most important field in this file. The scheduler fires every five
   * minutes and its ticks overlap under load, so "enqueue the campaign that just
   * became due" runs repeatedly against the same campaign. Without a key that
   * places the call twice, which is the failure this whole service is organised
   * around.
   *
   * Scoped per queue, and derived from the *work* rather than from the moment —
   * `campaign.run:<id>` and not `campaign.run:<id>:<timestamp>` — because a key
   * containing the clock deduplicates nothing across ticks.
   */
  readonly idempotencyKey?: string;
  /** Earliest run time. For a retry backoff or an out-of-hours contact. */
  readonly runAt?: Date;
  /**
   * Attempts before the job dead-letters, including the first. Defaults per kind
   * in `defaultAttempts` below.
   */
  readonly maxAttempts?: number;
};

/** A job as a handler receives it, with the queue's own bookkeeping attached. */
export type DeliveredJob = {
  readonly id: string;
  readonly job: Job;
  /** 1 on first delivery. A handler reads this to log, never to decide correctness. */
  readonly attempt: number;
  readonly maxAttempts: number;
  /** The key this job was deduplicated on, when it had one. */
  readonly idempotencyKey?: string;
};

/**
 * How many times each kind is attempted before it dead-letters.
 *
 * Per kind rather than global, because the right number follows from what failure
 * means. A recording fetch races a provider's retention window and is worth pushing
 * hardest. A campaign run is resumable and re-enqueued by the scheduler anyway, so
 * it does not need many. A rollup is idempotent and cheap; a webhook is somebody
 * else's flaky endpoint.
 */
export const defaultAttempts = {
  "campaign.run": 3,
  "knowledge.ingest": 3,
  "recording.fetch": 8,
  "webhook.deliver": 6,
  "usage.rollup": 3,
} satisfies Record<JobKind, number>;

/**
 * Backoff before the nth attempt, in milliseconds.
 *
 * Exponential from 5 seconds, capped at 10 minutes, with jitter. The cap matters
 * more than the curve: uncapped exponential backoff on 8 attempts reaches several
 * hours, which for a recording fetch means the provider has deleted the file before
 * the last attempt runs.
 *
 * The jitter is not decoration. When a provider has an outage, every job in the
 * queue fails at once and retries on an identical schedule, so an unjittered
 * backoff reconverges the entire backlog onto the same instant and hits the
 * recovering provider with the whole thundering herd.
 */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(5_000 * 2 ** Math.max(0, attempt - 1), 600_000);
  // Full jitter over [0.5, 1.0) of the base. A lower bound keeps the curve
  // meaningful, where jitter over [0, 1) would let a late attempt retry almost
  // immediately.
  return Math.round(base * (0.5 + random() * 0.5));
}

// ------------------------------------------------------------------ the queue

/**
 * What a handler reports back.
 *
 * Distinct from `Result` on purpose. A handler's failure has to say whether the
 * queue should retry it, and that is not the same question as whether the
 * underlying error was retryable: a `provider_timeout` on attempt 8 of 8 is
 * retryable as an error and terminal as a job. Making it explicit stops the router
 * from having to infer it.
 */
export type JobOutcome =
  | { readonly status: "completed" }
  /** Failed, try again later. The queue applies backoff and the attempt ceiling. */
  | { readonly status: "retry"; readonly reason: string }
  /** Failed permanently. Goes straight to the dead-letter queue. */
  | { readonly status: "dead_letter"; readonly reason: string }
  /**
   * Nothing to do, and that is correct — the work was already done, or a
   * precondition means it no longer applies.
   *
   * Separate from `completed` so the metric "jobs that did work" stays meaningful.
   * Under at-least-once delivery a duplicate is normal traffic, not an anomaly, and
   * counting duplicates as successes hides how much of the queue is redundant.
   */
  | { readonly status: "skipped"; readonly reason: string };

export type JobHandler = (delivered: DeliveredJob) => Promise<JobOutcome>;

/**
 * The queue.
 *
 * Deliberately small. Everything a backend could offer that is not here — priority
 * classes, rate limiting per tenant, job progress — is absent because no handler
 * needs it yet, and each one is a thing the in-memory fake would have to reimplement
 * faithfully to stay a useful test double.
 */
export type JobQueue = {
  /**
   * Adds a job, or returns the existing one when `idempotencyKey` collides.
   *
   * `deduplicated` tells the caller which happened. The scheduler logs it: a tick
   * where every enqueue deduplicates is the system working, and a tick where none
   * do after a restart is worth noticing.
   */
  readonly enqueue: (
    job: Job,
    options?: EnqueueOptions,
  ) => Promise<{ readonly id: string; readonly deduplicated: boolean }>;

  /** Registers the handler for one kind. One handler per kind, set before `start`. */
  readonly register: (kind: JobKind, handler: JobHandler) => void;

  /** Begins processing. Resolves once the workers are running, not when drained. */
  readonly start: () => Promise<void>;

  /**
   * Stops accepting work and waits for in-flight jobs to finish.
   *
   * Called on SIGTERM. Render sends it then waits, so draining is what lets a
   * campaign batch finish its current contact instead of being cut off between
   * placing a call and recording that it placed it.
   */
  readonly close: () => Promise<void>;
};

/**
 * Validates a payload that came off the wire.
 *
 * A queued job was serialised by whatever code was deployed when it was
 * enqueued, which may be a release older than the handler about to run. So this is
 * a real trust boundary, not ceremony: a renamed payload field would otherwise
 * reach a handler as `undefined` and be discovered by whatever it broke.
 */
export function parseJob(kind: string, payload: JsonValue): Job | null {
  // `JsonValue` rather than `unknown`: a job came out of a broker as JSON, so this is
  // the widest type the value can actually have, and it is still fully unparsed until
  // the schema below runs. This function *is* the boundary the lint rules ask for.
  const parsed = jobSchema.safeParse({ kind, payload });
  return parsed.success ? parsed.data : null;
}
