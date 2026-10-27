import {
  callAnalyzeKey,
  callPlaceKey,
  callGuardrailsSchema,
  campaignRunKey,
  knowledgeIngestKey,
  recordingFetchKey,
  retryConfigSchema,
  usageRollupKey,
} from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { and, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { contactTimezone, hasDueContacts } from "../campaign/contacts";
import { completeCampaignIfFinished } from "../campaign/progress";
import { utcDay } from "../jobs/usage-rollup";
import { findRecordingsToFetch } from "../jobs/recording-fetch";
import { thrownFields, type Logger } from "../observability/logger";
import type { JobQueue } from "../queue/types";
import { decideRetry } from "./retry-policy";
import { mayCallNow, millisecondsUntilWindowOpens, resolveCallingWindow } from "./calling-window";
import { sweepExpired } from "./sweep";

/**
 * One scheduler tick.
 *
 * Runs from the `voxai-scheduler` cron every five minutes, which sets two hard
 * constraints that shape everything here.
 *
 * ## It must be idempotent
 *
 * Render can start a tick while the previous one is still running, and a retried cron
 * invocation is indistinguishable from a fresh one. So no step here may do anything
 * twice-harmful:
 *
 * - **Enqueueing** is deduplicated by a key derived from the work
 *   (`campaign-run:<id>`, `recording:<callId>`, `kb-ingest:<sourceId>`,
 *   `usage-rollup:<day>`), never from the clock. Two overlapping ticks that both notice the same due campaign produce one
 *   job. This is the property the idempotency test asserts directly.
 * - **Retry scheduling** is a conditional `UPDATE` that only matches a contact still
 *   in a state that needs scheduling, so the second tick's update matches nothing.
 * - **The sweep** is a delete predicated on expiry, which is idempotent by
 *   construction.
 * - **The rollup** is recomputed rather than accumulated, per its own module.
 *
 * Nothing in a tick places a call directly. It only enqueues, and the campaign runner
 * owns the claim-then-dial sequence — so the guarantee that a recipient is dialled once
 * lives in one place rather than being duplicated in the cron.
 *
 * ## It must finish fast
 *
 * A tick that overran five minutes would overlap itself indefinitely and drift further
 * behind. Every query is bounded by a `LIMIT`, and the work left over is picked up by
 * the next tick — the tick is a repeatedly-run reconciler, not a batch that must
 * complete. That is also why the steps run sequentially and are individually caught: a
 * failing sweep must not stop retries from being scheduled.
 */

/** Ceilings per step, so one tick's cost is bounded regardless of backlog. */
const MAX_CAMPAIGNS = 100;
const MAX_RETRY_CONTACTS = 500;
const MAX_RECORDINGS = 200;
const MAX_CALL_ANALYSES = 200;
const MAX_SCHEDULED_CALLS = 200;

/**
 * How far back the analysis reconciler looks. A campaign call older than this that was
 * never analysed was most likely placed before analysis existed, and reading a backlog of
 * those would spend a workspace's model credit on calls nobody is waiting for.
 */
const CALL_ANALYSIS_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1_000;

/**
 * How long after a call ends before the reconciler takes it. The engine enqueues the
 * analysis at hangup; this gives that job a head start rather than racing it.
 */
const CALL_ANALYSIS_GRACE_MS = 2 * 60 * 1_000;
const MAX_KNOWLEDGE_SOURCES = 200;

export type TickDependencies = {
  readonly queue: JobQueue;
  readonly logger: Logger;
  readonly now: () => Date;
  /** False on the cron service, which has no S3 configuration. */
  readonly hasStorage: boolean;
};

export type TickSummary = {
  readonly campaignsEnqueued: number;
  readonly campaignsDeduplicated: number;
  readonly campaignsCompleted: number;
  readonly retriesScheduled: number;
  readonly retriesExhausted: number;
  readonly recordingsEnqueued: number;
  readonly knowledgeSourcesEnqueued: number;
  readonly callAnalysesEnqueued: number;
  readonly scheduledCallsEnqueued: number;
  readonly sessionsSwept: number;
  readonly verificationsSwept: number;
  readonly rollupsEnqueued: number;
  /** Steps that threw. A non-zero count means the tick was partial. */
  readonly failedSteps: number;
};

/**
 * Runs every step of a tick.
 *
 * Each step is wrapped, so one failing does not abandon the rest. A scheduler that
 * aborted on the first error would let a transient failure in the recording sweep stop
 * campaigns from being dispatched — and the two have nothing to do with each other.
 */
export async function runSchedulerTick(dependencies: TickDependencies): Promise<TickSummary> {
  const { logger } = dependencies;
  const now = dependencies.now();

  let failedSteps = 0;

  const campaigns = await step(logger, "dispatch_campaigns", failedSteps, () =>
    dispatchCampaigns({ ...dependencies, now }),
  );
  failedSteps = campaigns.failedSteps;

  const retries = await step(logger, "schedule_retries", failedSteps, () => scheduleRetries());
  failedSteps = retries.failedSteps;

  // After retries, which is where a campaign's last contact is settled.
  const completed = await step(logger, "complete_campaigns", failedSteps, () =>
    completeFinishedCampaigns(),
  );
  failedSteps = completed.failedSteps;

  const recordings = await step(logger, "enqueue_recordings", failedSteps, () =>
    enqueueRecordings(dependencies),
  );
  failedSteps = recordings.failedSteps;

  const knowledge = await step(logger, "enqueue_knowledge_ingests", failedSteps, () =>
    enqueueKnowledgeIngests(dependencies),
  );
  failedSteps = knowledge.failedSteps;

  const analyses = await step(logger, "enqueue_call_analyses", failedSteps, () =>
    enqueueCallAnalyses({ ...dependencies, now }),
  );
  failedSteps = analyses.failedSteps;

  const scheduledCalls = await step(logger, "enqueue_scheduled_calls", failedSteps, () =>
    enqueueScheduledCalls({ ...dependencies, now }),
  );
  failedSteps = scheduledCalls.failedSteps;

  const swept = await step(logger, "sweep_expired", failedSteps, () =>
    sweepExpired({ logger, now }),
  );
  failedSteps = swept.failedSteps;

  const rollups = await step(logger, "enqueue_rollup", failedSteps, () =>
    enqueueRollup({ ...dependencies, now }),
  );
  failedSteps = rollups.failedSteps;

  const summary: TickSummary = {
    campaignsEnqueued: campaigns.value?.enqueued ?? 0,
    campaignsDeduplicated: campaigns.value?.deduplicated ?? 0,
    campaignsCompleted: completed.value?.completed ?? 0,
    retriesScheduled: retries.value?.scheduled ?? 0,
    retriesExhausted: retries.value?.exhausted ?? 0,
    recordingsEnqueued: recordings.value?.enqueued ?? 0,
    knowledgeSourcesEnqueued: knowledge.value?.enqueued ?? 0,
    callAnalysesEnqueued: analyses.value?.enqueued ?? 0,
    scheduledCallsEnqueued: scheduledCalls.value?.enqueued ?? 0,
    sessionsSwept: swept.value?.sessions ?? 0,
    verificationsSwept: swept.value?.verifications ?? 0,
    rollupsEnqueued: rollups.value?.enqueued ?? 0,
    failedSteps,
  };

  logger.info("scheduler tick finished", { ...summary });
  return summary;
}

/** One step's result, and the running count of failures. */
type StepResult<T> = { readonly value: T | null; readonly failedSteps: number };

/**
 * Runs one step, converting a throw into a logged failure.
 *
 * The steps return plain values rather than `Result` because their failures are
 * genuinely unexpected — a database being unreachable — rather than outcomes a caller
 * chooses between. `AGENTS.md` §5 reserves exceptions for exactly that, and this is the
 * boundary that catches them rather than swallowing them silently.
 */
async function step<T>(
  logger: Logger,
  name: string,
  failedSoFar: number,
  run: () => Promise<T>,
): Promise<StepResult<T>> {
  try {
    return { value: await run(), failedSteps: failedSoFar };
  } catch (cause) {
    logger.error("scheduler step failed", { step: name, ...thrownFields(cause) });
    return { value: null, failedSteps: failedSoFar + 1 };
  }
}

/**
 * Completes every running campaign with nothing left to dial.
 *
 * The runner completes a campaign when a pass finds nothing to claim, but a campaign's
 * last contact is usually settled later, here in the tick, once its call has ended. By
 * then no contact is due, so `dispatchCampaigns` never runs the campaign again, and
 * without this step it would stay running for good.
 */
async function completeFinishedCampaigns(): Promise<{ readonly completed: number }> {
  const running = await getDb()
    .select({ id: schema.campaign.id, workspaceId: schema.campaign.workspaceId })
    .from(schema.campaign)
    .where(eq(schema.campaign.status, "running"))
    .limit(MAX_CAMPAIGNS);

  let completed = 0;
  for (const campaign of running) {
    // eslint-disable-next-line no-await-in-loop -- bounded, and each update is one indexed statement
    const finished = await completeCampaignIfFinished({
      workspaceId: campaign.workspaceId,
      campaignId: campaign.id,
    });
    if (finished) completed += 1;
  }
  return { completed };
}

/**
 * Enqueues a runner for every campaign with work due.
 *
 * Covers both a scheduled campaign whose start time has arrived and a running campaign
 * the queue may have lost track of. The second case is the reconciliation that makes an
 * in-memory queue survivable: a `campaign.run` job lost to a restart is re-created here
 * from the campaign's own state.
 *
 * The calling window is *not* applied here, deliberately. It depends on each contact's
 * own timezone, so it can only be evaluated per contact — which the runner does, right
 * before dialling. Filtering campaigns by window at this level would use one zone for a
 * whole list and be wrong for most of it.
 */
async function dispatchCampaigns(params: {
  readonly queue: JobQueue;
  readonly logger: Logger;
  readonly now: Date;
}): Promise<{ readonly enqueued: number; readonly deduplicated: number }> {
  const db = getDb();

  const due = await db
    .select({
      id: schema.campaign.id,
      workspaceId: schema.campaign.workspaceId,
      status: schema.campaign.status,
    })
    .from(schema.campaign)
    .where(
      and(
        inArray(schema.campaign.status, ["scheduled", "running"]),
        // A scheduled campaign waits for its time; a running one is always eligible.
        // `isNull` covers a running campaign that never had a `scheduledAt`.
        or(
          eq(schema.campaign.status, "running"),
          isNull(schema.campaign.scheduledAt),
          lte(schema.campaign.scheduledAt, params.now),
        ),
      ),
    )
    .limit(MAX_CAMPAIGNS);

  let enqueued = 0;
  let deduplicated = 0;

  for (const campaign of due) {
    // Asked per campaign rather than joined into the query above, because "has a
    // contact due" needs the same `next_attempt_at` comparison the claim uses and
    // keeping the two in one function stops them drifting apart. Bounded by
    // `MAX_CAMPAIGNS`, so this is at most 100 cheap indexed lookups.
    const hasWork =
      campaign.status === "scheduled" ||
      (await hasDueContacts({
        workspaceId: campaign.workspaceId,
        campaignId: campaign.id,
        now: params.now,
      }));

    if (!hasWork) continue;

    const result = await params.queue.enqueue(
      {
        kind: "campaign.run",
        payload: { workspaceId: campaign.workspaceId, campaignId: campaign.id },
      },
      // The key that makes overlapping ticks safe. Derived from the campaign alone —
      // no timestamp — so a second tick noticing the same campaign gets the first
      // tick's job back instead of adding another.
      { idempotencyKey: campaignRunKey(campaign.id) },
    );

    if (result.deduplicated) deduplicated += 1;
    else enqueued += 1;
  }

  return { enqueued, deduplicated };
}

/**
 * Schedules the next attempt for contacts whose call has finished.
 *
 * A contact left in `dialing` with a terminal call is one the engine finished and
 * nothing has decided about. This applies `RetryConfig` to each: eligible contacts go
 * back to `pending` with a `nextAttemptAt`, exhausted ones become terminal.
 *
 * The window is consulted here as well as in the runner, but for a different purpose:
 * to push `nextAttemptAt` to when the recipient's window opens, so a contact retried at
 * 2am local is not woken by the retry. Without it, a 45-minute interval on a call that
 * ended at 20:50 would come due at 21:35 — outside a 9-21 window — and the runner would
 * then defer it anyway, costing a claim and release per tick until morning.
 */
async function scheduleRetries(): Promise<{
  readonly scheduled: number;
  readonly exhausted: number;
}> {
  // Takes no clock. Every retry delay is measured from the call's own `endedAt` by
  // `decideRetry`, not from when this tick happens to run — so a tick delayed by queue
  // lag schedules the same instant an on-time tick would, which is what keeps two
  // overlapping ticks from disagreeing about when a retry is due.
  const db = getDb();

  // Contacts mid-flight whose call has reached a terminal state. Joined to the call
  // through `last_call_id`, so this only sees contacts whose call was recorded — the
  // ones where it was not are the campaign runner's reconciliation to handle, and it
  // reconciles them by idempotency key rather than by this join.
  const finished = await db
    .select({
      contactId: schema.campaignContact.id,
      campaignId: schema.campaignContact.campaignId,
      workspaceId: schema.campaign.workspaceId,
      attempts: schema.campaignContact.attempts,
      variables: schema.campaignContact.variables,
      retryConfig: schema.campaign.retryConfig,
      campaignStatus: schema.campaign.status,
      callStatus: schema.call.status,
      callEndedAt: schema.call.endedAt,
      agentConfig: schema.agentVersion.config,
    })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .innerJoin(schema.call, eq(schema.call.id, schema.campaignContact.lastCallId))
    .innerJoin(schema.agent, eq(schema.agent.id, schema.campaign.agentId))
    .leftJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
    .where(
      and(
        eq(schema.campaignContact.status, "dialing"),
        isNotNull(schema.call.endedAt),
        inArray(schema.call.status, [
          "completed",
          "no_answer",
          "busy",
          "rejected",
          "disconnected",
          "failed",
          "canceled",
        ]),
        // A paused or aborted campaign's contacts are left exactly as they are. A user
        // stopped it, and scheduling a retry would be the scheduler overriding that.
        inArray(schema.campaign.status, ["running", "scheduled"]),
      ),
    )
    .limit(MAX_RETRY_CONTACTS);

  let scheduled = 0;
  let exhausted = 0;

  for (const row of finished) {
    if (row.callEndedAt === null) continue;

    const retryParsed = retryConfigSchema.safeParse(row.retryConfig ?? {});
    const config = retryParsed.success ? retryParsed.data : retryConfigSchema.parse({});

    const decision = decideRetry({
      config,
      status: row.callStatus,
      attemptsMade: row.attempts,
      endedAt: row.callEndedAt,
    });

    if (!decision.shouldRetry) {
      // `completed` is the contact being reached, which is the success case.
      // Everything else terminal without a retry is a contact we could not reach.
      const status = row.callStatus === "completed" ? "done" : "failed";
      const updated = await db
        .update(schema.campaignContact)
        .set({ status, nextAttemptAt: null })
        .where(
          and(
            eq(schema.campaignContact.id, row.contactId),
            // The guard that makes a second tick a no-op: the first tick moved this
            // row out of `dialing`, so this matches nothing.
            eq(schema.campaignContact.status, "dialing"),
          ),
        )
        .returning({ id: schema.campaignContact.id });
      if (updated.length > 0) exhausted += 1;
      continue;
    }

    // Push the retry into the recipient's calling window if it would land outside it.
    const guardrailsParsed = callGuardrailsSchema.safeParse(row.agentConfig?.guardrails ?? {});
    const guardrails = guardrailsParsed.success
      ? guardrailsParsed.data
      : callGuardrailsSchema.parse({});

    let nextAttemptAt = decision.nextAttemptAt;
    const timezone = contactTimezone(row.variables);
    const allowed = mayCallNow({ guardrails, contactTimezone: timezone, at: nextAttemptAt });

    if (allowed.ok && !allowed.value) {
      const window = resolveCallingWindow({ guardrails, contactTimezone: timezone });
      if (window.ok) {
        nextAttemptAt = new Date(
          nextAttemptAt.getTime() + millisecondsUntilWindowOpens(window.value, nextAttemptAt),
        );
      }
    }

    const updated = await db
      .update(schema.campaignContact)
      .set({ status: "pending", nextAttemptAt })
      .where(
        and(
          eq(schema.campaignContact.id, row.contactId),
          eq(schema.campaignContact.status, "dialing"),
        ),
      )
      .returning({ id: schema.campaignContact.id });

    if (updated.length > 0) scheduled += 1;
  }

  return { scheduled, exhausted };
}

/**
 * Enqueues a fetch for every recording not yet stored.
 *
 * The reconciler for the most time-sensitive job in the service. A `recording.fetch`
 * lost to a restart would otherwise never run, and the provider deletes the file — so
 * this asks the database rather than trusting the queue, which is the component that may
 * have lost it.
 */
async function enqueueRecordings(params: {
  readonly queue: JobQueue;
  readonly hasStorage: boolean;
  readonly logger: Logger;
}): Promise<{ readonly enqueued: number }> {
  if (!params.hasStorage) {
    // The cron service has no S3 variables. Enqueueing jobs that are certain to
    // dead-letter would bury the real signal, so this reports once and stops.
    params.logger.debug("storage not configured; skipping recording reconciliation");
    return { enqueued: 0 };
  }

  const pending = await findRecordingsToFetch({ limit: MAX_RECORDINGS });

  let enqueued = 0;
  for (const recording of pending) {
    const result = await params.queue.enqueue(
      {
        kind: "recording.fetch",
        payload: {
          workspaceId: recording.workspaceId,
          callId: recording.callId,
          recordingUrl: recording.recordingUrl,
        },
      },
      { idempotencyKey: recordingFetchKey(recording.callId) },
    );
    if (!result.deduplicated) enqueued += 1;
  }

  return { enqueued };
}

/**
 * Enqueues an ingest for every knowledge source still waiting to be indexed.
 *
 * The web app enqueues when it writes a source, in the same transaction. This is the
 * reconciler behind it, like `enqueueRecordings`: a job lost to a bug, or a source
 * written before the web app enqueued at all, is re-created here from the source's own
 * status. Keyed on the source, so a source whose job is already queued deduplicates.
 *
 * Only `pending`. A source left `processing` by a crashed worker is retried by the job's
 * own lease, which outlives the crash.
 */
async function enqueueKnowledgeIngests(params: {
  readonly queue: JobQueue;
}): Promise<{ readonly enqueued: number }> {
  const db = getDb();
  const pending = await db
    .select({
      sourceId: schema.knowledgeSource.id,
      knowledgeBaseId: schema.knowledgeSource.knowledgeBaseId,
      workspaceId: schema.knowledgeBase.workspaceId,
    })
    .from(schema.knowledgeSource)
    .innerJoin(
      schema.knowledgeBase,
      eq(schema.knowledgeBase.id, schema.knowledgeSource.knowledgeBaseId),
    )
    .where(eq(schema.knowledgeSource.status, "pending"))
    .limit(MAX_KNOWLEDGE_SOURCES);

  let enqueued = 0;
  for (const source of pending) {
    const result = await params.queue.enqueue(
      { kind: "knowledge.ingest", payload: source },
      { idempotencyKey: knowledgeIngestKey(source.sourceId) },
    );
    if (!result.deduplicated) enqueued += 1;
  }
  return { enqueued };
}

/**
 * Enqueues an analysis for every recent campaign call that has not had one.
 *
 * The reconciler behind the engine's enqueue at hangup, like `enqueueRecordings`: an
 * engine that crashed after finalising, or a call ended by the carrier rather than the
 * session, still gets its results. Keyed on the call, so one already queued deduplicates.
 */
async function enqueueCallAnalyses(params: {
  readonly queue: JobQueue;
  readonly now: Date;
}): Promise<{ readonly enqueued: number }> {
  const db = getDb();
  const pending = await db
    .select({ callId: schema.call.id, workspaceId: schema.call.workspaceId })
    .from(schema.call)
    .where(
      and(
        isNotNull(schema.call.batchId),
        isNull(schema.call.analyzedAt),
        isNotNull(schema.call.endedAt),
        lte(schema.call.endedAt, new Date(params.now.getTime() - CALL_ANALYSIS_GRACE_MS)),
        gte(schema.call.endedAt, new Date(params.now.getTime() - CALL_ANALYSIS_LOOKBACK_MS)),
      ),
    )
    .limit(MAX_CALL_ANALYSES);

  let enqueued = 0;
  for (const call of pending) {
    const result = await params.queue.enqueue(
      { kind: "call.analyze", payload: call },
      { idempotencyKey: callAnalyzeKey(call.callId) },
    );
    if (!result.deduplicated) enqueued += 1;
  }
  return { enqueued };
}

/**
 * Enqueues a dial for every scheduled call that has fallen due and is still pending.
 *
 * The dashboard enqueues each one to run at its time when it is scheduled; this is the
 * reconciler behind that, for a job the queue lost. Keyed on the scheduled call, so one
 * already queued deduplicates.
 */
async function enqueueScheduledCalls(params: {
  readonly queue: JobQueue;
  readonly now: Date;
}): Promise<{ readonly enqueued: number }> {
  const db = getDb();
  const due = await db
    .select({
      scheduledCallId: schema.scheduledCall.id,
      workspaceId: schema.scheduledCall.workspaceId,
    })
    .from(schema.scheduledCall)
    .where(
      and(
        eq(schema.scheduledCall.status, "pending"),
        lte(schema.scheduledCall.scheduledAt, params.now),
      ),
    )
    .limit(MAX_SCHEDULED_CALLS);

  let enqueued = 0;
  for (const call of due) {
    const result = await params.queue.enqueue(
      { kind: "call.place", payload: call },
      { idempotencyKey: callPlaceKey(call.scheduledCallId) },
    );
    if (!result.deduplicated) enqueued += 1;
  }
  return { enqueued };
}

/**
 * Enqueues the usage rollup for today, and for yesterday.
 *
 * Yesterday as well as today because a call that ended at 23:58 is charged a moment
 * later, so yesterday's row is still changing shortly after midnight. Re-running it is
 * free — the rollup recomputes rather than accumulates — and the alternative is a
 * permanently understated final day.
 *
 * Both are keyed on the day, so the 288 ticks in a day produce one job per day rather
 * than 288.
 */
async function enqueueRollup(params: {
  readonly queue: JobQueue;
  readonly now: Date;
}): Promise<{ readonly enqueued: number }> {
  const today = utcDay(params.now);
  const yesterday = utcDay(new Date(params.now.getTime() - 86_400_000));

  let enqueued = 0;
  for (const day of new Set([today, yesterday])) {
    const result = await params.queue.enqueue(
      { kind: "usage.rollup", payload: { day } },
      { idempotencyKey: usageRollupKey({ day }) },
    );
    if (!result.deduplicated) enqueued += 1;
  }
  return { enqueued };
}
