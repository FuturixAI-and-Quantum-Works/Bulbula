import { z } from "zod";
import type { JsonValue } from "./tool";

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
  /** Remove a deleted knowledge source from the hosted store that holds its text. */
  "knowledge.remove",
  /** Download a finished call's recording into object storage. Time-sensitive. */
  "recording.fetch",
  /** POST a call result to a customer's endpoint, signed. */
  "webhook.deliver",
  /** Aggregate a day's calls into `dailyUsage` counts and durations. */
  "usage.rollup",
  /** Read a finished campaign call against its brief: collected data, outcome, summary. */
  "call.analyze",
  /** Dial one call someone scheduled from the dashboard, when its time comes. */
  "call.place",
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

/**
 * The source row is already gone when this runs, so the payload carries everything the
 * handler needs to find the remote copy: the base, for its backend, and the source id,
 * which is the remote document's key.
 */
export const knowledgeRemovePayloadSchema = workspaceScoped.extend({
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

export const callAnalyzePayloadSchema = workspaceScoped.extend({
  callId: z.string().uuid(),
});

export const callPlacePayloadSchema = workspaceScoped.extend({
  scheduledCallId: z.string().uuid(),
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
  z.object({ kind: z.literal("knowledge.remove"), payload: knowledgeRemovePayloadSchema }),
  z.object({ kind: z.literal("recording.fetch"), payload: recordingFetchPayloadSchema }),
  z.object({ kind: z.literal("webhook.deliver"), payload: webhookDeliverPayloadSchema }),
  z.object({ kind: z.literal("usage.rollup"), payload: usageRollupPayloadSchema }),
  z.object({ kind: z.literal("call.analyze"), payload: callAnalyzePayloadSchema }),
  z.object({ kind: z.literal("call.place"), payload: callPlacePayloadSchema }),
]);

export type Job = z.infer<typeof jobSchema>;
export type JobPayload<Kind extends JobKind> = Extract<Job, { kind: Kind }>["payload"];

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
  "knowledge.remove": 3,
  "recording.fetch": 8,
  "webhook.deliver": 6,
  "usage.rollup": 3,
  // A model call that may meet a provider having a bad minute; the scheduler re-creates
  // it from the call row if it is lost, so a few attempts are enough.
  "call.analyze": 4,
  // A person is expecting this call at a time they chose, so a carrier's bad minute is
  // worth a few tries; past that the call is late enough to report as failed.
  "call.place": 3,
} satisfies Record<JobKind, number>;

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

// ---------------------------------------------------------------------- keys

/**
 * Queue deduplication keys, one per job kind that has one.
 *
 * Derived from the work, never from the clock, by the rule explained at the top of
 * `apps/worker/src/idempotency.ts`. They live beside the contract so every producer —
 * the scheduler, the worker's self-requeue, and the web app — computes the same string.
 */

/**
 * The key for a usage rollup.
 *
 * A day plus an optional tenant. The rollup itself is an upsert and therefore
 * idempotent regardless, so this key exists to suppress redundant *work* rather than
 * to prevent double-writing — the scheduler enqueues the same day's rollup every
 * five minutes, and running it 288 times a day is waste, not corruption.
 */
export function usageRollupKey(params: {
  readonly day: string;
  readonly workspaceId?: string | undefined;
}): string {
  return params.workspaceId === undefined
    ? `usage-rollup:${params.day}`
    : `usage-rollup:${params.day}:${params.workspaceId}`;
}

/**
 * The key for fetching one call's recording.
 *
 * Keyed on the call, not the URL: a provider can hand out a different URL for the
 * same recording, and keying on the URL would download it twice into two S3 objects.
 */
export function recordingFetchKey(callId: string): string {
  return `recording:${callId}`;
}

/**
 * The key for ingesting one knowledge source.
 *
 * Keyed on the source rather than the knowledge base, because a base has many
 * sources and each is ingested independently. Re-ingestion is made safe by the
 * handler deleting the source's existing chunks inside the same transaction that
 * writes the new ones, not by this key.
 */
export function knowledgeIngestKey(sourceId: string): string {
  return `kb-ingest:${sourceId}`;
}

/**
 * The key for removing one knowledge source from its hosted store.
 *
 * Keyed on the source, like ingestion. A source is deleted once, so a second job for the
 * same id is only ever a duplicate.
 */
export function knowledgeRemoveKey(sourceId: string): string {
  return `kb-remove:${sourceId}`;
}

/**
 * The key for analysing one call.
 *
 * The call alone: a call is analysed once, and the engine at hangup and the scheduler's
 * reconciler both enqueue it, so the two must collapse into one job.
 */
export function callAnalyzeKey(callId: string): string {
  return `call-analyze:${callId}`;
}

/**
 * The key for dialling one scheduled call.
 *
 * The scheduled call alone: the dashboard enqueues it when the call is scheduled and the
 * scheduler re-enqueues one still owed, and the two must not dial the person twice. The
 * engine is also given `scheduledCallIdempotencyKey` as the call's own idempotency key, so
 * even a duplicate job that got past this one finds the call it already placed.
 */
export function callPlaceKey(scheduledCallId: string): string {
  return `call-place:${scheduledCallId}`;
}

export function scheduledCallIdempotencyKey(scheduledCallId: string): string {
  return `scheduled-call:${scheduledCallId}`;
}

/**
 * The key for a campaign run.
 *
 * The campaign id alone. A campaign is a single long-running walk over its contacts,
 * so a second concurrent runner is never wanted — and unlike the call keys, there is
 * no attempt number that should make one legitimate. Two ticks noticing the same due
 * campaign collapse to one job.
 */
export function campaignRunKey(campaignId: string): string {
  return `campaign-run:${campaignId}`;
}
