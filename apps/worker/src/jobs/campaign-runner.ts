import {
  callGuardrailsSchema,
  retryConfigSchema,
  type CallGuardrails,
  type RetryConfig,
} from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { EngineClient } from "../clients/engine-client";
import { campaignCallKey } from "../idempotency";
import { errorFields, type Logger } from "../observability/logger";
import {
  attachCall,
  claimContacts,
  contactTimezone,
  countDialing,
  finishContact,
  hasUnfinishedContacts,
  reconcileStalledContacts,
  releaseContact,
  type ClaimedContact,
} from "../campaign/contacts";
import { completeCampaignIfFinished, readCampaignProgress } from "../campaign/progress";
import { mayCallNow, millisecondsUntilWindowOpens, resolveCallingWindow } from "../scheduling/calling-window";
import type { DeliveredJob, JobOutcome, JobPayload } from "../queue/types";

/**
 * The campaign runner: walk a campaign's contacts and place calls.
 *
 * ## Resumability
 *
 * A worker restart mid-campaign must not re-call anyone. Three things make that true,
 * and none of them is "keep track of where we were":
 *
 * 1. **Position is in the database, not in the job.** The job payload is a campaign
 *    id. Where the walk has reached is whatever `campaign_contact.status` says, so a
 *    restart resumes by asking the same question the first run asked.
 * 2. **A contact is claimed before it is dialled**, by a conditional `UPDATE` that
 *    also increments its attempt counter. See `campaign/contacts.ts` — that is where
 *    the race is decided and where the recovery of a stranded claim is explained.
 * 3. **Every call carries a derived idempotency key.** Even if a claim is somehow
 *    replayed at the same attempt number, the engine's unique constraint on
 *    `(workspace_id, idempotency_key)` collapses the second request into a lookup of
 *    the first.
 *
 * ## Why this handler returns rather than looping to completion
 *
 * It places at most one batch — up to the campaign's remaining concurrency — then
 * re-enqueues itself if work remains. A handler that looped until the campaign
 * finished would hold one worker slot for hours, make a deploy's drain window
 * unbounded, and turn every transient failure into a restart of the whole walk. The
 * batch-and-requeue shape means the unit of work is small, and the scheduler is a
 * second, independent path that re-enqueues a campaign nothing else picked up.
 */

/** How many contacts one invocation will claim, whatever the campaign's concurrency. */
const MAX_BATCH = 25;

export type CampaignRunnerDependencies = {
  readonly engine: EngineClient;
  readonly logger: Logger;
  /** Injected so a test can drive the calling window without waiting for a clock. */
  readonly now: () => Date;
  /** Re-enqueues this campaign when work remains. */
  readonly requeue: (params: {
    readonly workspaceId: string;
    readonly campaignId: string;
    readonly runAt?: Date;
  }) => Promise<void>;
};

/**
 * The campaign row this handler needs, plus the agent's guardrails.
 *
 * Read in one query rather than two so a campaign cannot be seen as `running` with a
 * version of the agent config from a moment later.
 */
type CampaignContext = {
  readonly status: string;
  readonly concurrency: number;
  readonly agentId: string;
  readonly retryConfig: RetryConfig;
  readonly guardrails: CallGuardrails;
  readonly fromNumbers: readonly string[];
};

export function createCampaignRunner(
  dependencies: CampaignRunnerDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function runCampaign(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "campaign.run") {
      return { status: "dead_letter", reason: "wrong job kind routed to campaign runner" };
    }
    const payload: JobPayload<"campaign.run"> = delivered.job.payload;
    const { workspaceId, campaignId } = payload;

    const logger = dependencies.logger.child({
      job: "campaign.run",
      workspaceId,
      campaignId,
      attempt: delivered.attempt,
    });

    const context = await readCampaignContext({ workspaceId, campaignId });
    if (context === null) {
      // Not retryable. A campaign that does not exist in this workspace will not come
      // into existence, and retrying would just dead-letter more slowly.
      return { status: "dead_letter", reason: "campaign not found in workspace" };
    }

    // `paused` and `aborted` are user decisions, and `completed` means someone else
    // finished it. All three are ordinary outcomes for a job that was enqueued before
    // the state changed, which is why this is `skipped` rather than a failure.
    if (context.status !== "running" && context.status !== "scheduled") {
      return { status: "skipped", reason: `campaign is ${context.status}` };
    }

    const now = dependencies.now();

    // Recover anything a previous worker stranded before claiming anything new, so a
    // crashed batch is reconciled rather than sitting in `dialing` while this run
    // works past it.
    const recovered = await reconcileStalledContacts({ workspaceId, campaignId, now });
    if (recovered.advanced > 0 || recovered.requeued > 0) {
      logger.info("recovered stalled contacts", {
        advanced: recovered.advanced,
        requeued: recovered.requeued,
      });
    }

    // A scheduled campaign whose time has come becomes `running` here rather than in
    // the scheduler, so the transition happens in the process that is about to dial.
    if (context.status === "scheduled") {
      await markRunning({ workspaceId, campaignId });
    }

    // The campaign's own concurrency, less what is already in flight. This is the
    // carrier-facing limit from `campaign.concurrency`, unrelated to how many jobs
    // this process runs.
    const inFlight = await countDialing({ workspaceId, campaignId });
    const budget = Math.min(Math.max(0, context.concurrency - inFlight), MAX_BATCH);

    if (budget === 0) {
      // At capacity. Re-enqueued rather than dropped, because nothing else will notice
      // that a slot freed up — the engine writes a terminal call status and does not
      // enqueue campaign work.
      await dependencies.requeue({
        workspaceId,
        campaignId,
        runAt: new Date(now.getTime() + 30_000),
      });
      return { status: "skipped", reason: "campaign at concurrency limit" };
    }

    const contacts = await claimContacts({ workspaceId, campaignId, limit: budget, now });

    if (contacts.length === 0) {
      // Nothing due. Either the campaign is finished, or every remaining contact is
      // waiting out a retry interval or its calling window.
      const finished = await completeCampaignIfFinished({ workspaceId, campaignId });
      if (finished) {
        const progress = await readCampaignProgress({ workspaceId, campaignId });
        logger.info("campaign completed", {
          total: progress.total,
          done: progress.done,
          failed: progress.failed,
          skipped: progress.skipped,
          connectRate: Number(progress.connectRate.toFixed(4)),
          spentMicros: progress.spentMicros,
        });
        return { status: "completed" };
      }
      if (await hasUnfinishedContacts({ workspaceId, campaignId })) {
        // Left for the scheduler rather than re-enqueued on a timer here. The waits
        // involved are retry intervals measured in tens of minutes, and a self-requeue
        // loop at that cadence is just a worse cron.
        return { status: "skipped", reason: "no contacts due yet" };
      }
      return { status: "completed" };
    }

    let placed = 0;
    let deferred = 0;
    let failed = 0;

    for (const contact of contacts) {
      // `no-await-in-loop` is not enabled for this package, and the sequence is
      // deliberate: contacts are dialled one at a time so the campaign's concurrency
      // is respected as a rate at the carrier rather than as a burst of `budget`
      // simultaneous requests, which is what a `Promise.all` here would produce and
      // what gets traffic flagged as spam.
      const outcome = await dialContact({
        contact,
        context,
        workspaceId,
        campaignId,
        now,
        engine: dependencies.engine,
        logger,
      });

      if (outcome === "placed") placed += 1;
      else if (outcome === "deferred") deferred += 1;
      else failed += 1;
    }

    logger.info("campaign batch finished", {
      claimed: contacts.length,
      placed,
      deferred,
      failed,
      inFlightBefore: inFlight,
    });

    // More to do: come back promptly. The short delay is not a rate limit, it is
    // headroom for the calls just placed to register as `dialing` before the next
    // batch measures the in-flight count.
    if (await hasUnfinishedContacts({ workspaceId, campaignId })) {
      await dependencies.requeue({
        workspaceId,
        campaignId,
        runAt: new Date(now.getTime() + 5_000),
      });
    } else {
      await completeCampaignIfFinished({ workspaceId, campaignId });
    }

    return { status: "completed" };
  };
}

/** What happened to one contact in a batch. */
type DialOutcome = "placed" | "deferred" | "failed";

/**
 * Places one call, or decides not to.
 *
 * The calling window is checked *here*, after the claim, rather than in the claim
 * query. It could not be in the query: the window depends on the recipient's
 * timezone, which lives in the contact's `variables` JSON and needs `Intl` to
 * evaluate against the IANA database — neither of which SQL can do. The cost is that
 * an out-of-hours contact is claimed and immediately released, which is why
 * `releaseContact` refunds the attempt.
 */
async function dialContact(params: {
  readonly contact: ClaimedContact;
  readonly context: CampaignContext;
  readonly workspaceId: string;
  readonly campaignId: string;
  readonly now: Date;
  readonly engine: EngineClient;
  readonly logger: Logger;
}): Promise<DialOutcome> {
  const { contact, context, workspaceId, campaignId, now, engine, logger } = params;

  const timezone = contactTimezone(contact.variables);

  const allowed = mayCallNow({
    guardrails: context.guardrails,
    contactTimezone: timezone,
    at: now,
  });

  if (!allowed.ok) {
    // The guardrail configuration itself is unusable — an inverted window, or an
    // unresolvable fallback zone. Skipping the contact is the only safe response:
    // dialling would mean calling someone at an hour nobody has authorised.
    logger.error("cannot evaluate the calling window; skipping contact", {
      contactId: contact.id,
      ...errorFields(allowed.error),
    });
    await finishContact({ contactId: contact.id, campaignId, status: "skipped" });
    return "failed";
  }

  if (!allowed.value) {
    // Out of hours. Deferred to when the window opens, so the scheduler does not
    // reconsider this contact every five minutes until morning.
    const window = resolveCallingWindow({
      guardrails: context.guardrails,
      contactTimezone: timezone,
    });
    const waitMs = window.ok ? millisecondsUntilWindowOpens(window.value, now) : 3_600_000;

    await releaseContact({
      contactId: contact.id,
      campaignId,
      nextAttemptAt: new Date(now.getTime() + waitMs),
      // No call was placed, so the attempt is given back. Without this a contact in a
      // distant timezone would exhaust its retries without ever ringing.
      attemptSpent: false,
    });

    logger.debug("contact deferred to its calling window", {
      contactId: contact.id,
      // The zone, not the number. A phone number is personal data and this line is
      // emitted per contact.
      timezone: timezone ?? context.guardrails.fallbackTimezone,
      waitMinutes: Math.round(waitMs / 60_000),
    });
    return "deferred";
  }

  const idempotencyKey = campaignCallKey({
    campaignId,
    contactId: contact.id,
    attemptNumber: contact.attempts,
  });

  const result = await engine.placeCall({
    workspaceId,
    agentId: context.agentId,
    toNumber: contact.toNumber,
    fromNumber: pickFromNumber(context.fromNumbers, contact.id),
    variables: contact.variables,
    batchId: campaignId,
    idempotencyKey,
    // The worker has already applied the window against the recipient's own zone,
    // which is stricter than the engine's check can be — it has no access to the
    // contact's timezone column. Passing `true` here would be wrong if the check above
    // had been skipped, which is why there is no path to this line that bypasses it.
    bypassGuardrails: true,
  });

  if (!result.ok) {
    if (result.error.retryable) {
      // The outcome may be unknown — a timeout could mean the call was placed. The
      // attempt is kept spent so the next pass computes a *different* key and the
      // engine's constraint can decide, and the contact goes back to pending for the
      // retry policy to consider.
      await releaseContact({
        contactId: contact.id,
        campaignId,
        nextAttemptAt: new Date(now.getTime() + 60_000),
        attemptSpent: true,
      });
      logger.warn("could not place call; will retry", {
        contactId: contact.id,
        ...errorFields(result.error),
      });
    } else {
      // A bad number or a misconfigured agent. Retrying spends carrier fees to fail
      // identically, which is the reasoning `retryConfigSchema` gives for excluding
      // `failed` from its defaults.
      await finishContact({ contactId: contact.id, campaignId, status: "failed" });
      logger.warn("call permanently rejected", {
        contactId: contact.id,
        ...errorFields(result.error),
      });
    }
    return "failed";
  }

  await attachCall({ contactId: contact.id, campaignId, callId: result.value.callId });

  if (result.value.deduplicated) {
    // The engine matched our key to a call it already had, so this attempt was
    // already placed — most likely by a previous worker that died before recording
    // it. Not an error, and worth a line only because a run where every call
    // deduplicates means something upstream is enqueueing too eagerly.
    logger.info("call already existed for this attempt", { contactId: contact.id });
  }

  return "placed";
}

/**
 * Chooses which of the workspace's numbers to dial from.
 *
 * Rotated by hashing the contact id rather than by a counter, because a counter is
 * per-process state and every worker would start it at zero — concentrating the first
 * calls of every batch on the first number, which is the pattern carriers flag.
 * Hashing is stable, so a retry of the same contact also comes from the same number,
 * which is what a recipient with caller ID expects.
 */
function pickFromNumber(
  numbers: readonly string[],
  contactId: string,
): string | undefined {
  if (numbers.length === 0) return undefined;
  let hash = 0;
  for (let index = 0; index < contactId.length; index += 1) {
    // A plain FNV-style accumulation. Not cryptographic and does not need to be: the
    // requirement is an even, stable spread over a handful of numbers.
    hash = (hash * 31 + contactId.charCodeAt(index)) % 2_147_483_647;
  }
  return numbers[hash % numbers.length];
}

/**
 * Reads the campaign and its agent's guardrails.
 *
 * `retryConfig` and `guardrails` are both parsed with their Zod schemas rather than
 * trusted, even though both are typed `jsonb` columns. The `$type<RetryConfig>()`
 * annotation is a compile-time claim about a column the database does not validate,
 * and these rows can predate the current shape of either schema. Parsing also fills
 * defaults, so a campaign created before `retryConfig` existed behaves like one
 * created with the defaults instead of crashing on a missing field.
 */
async function readCampaignContext(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<CampaignContext | null> {
  const db = getDb();

  const rows = await db
    .select({
      status: schema.campaign.status,
      concurrency: schema.campaign.concurrency,
      agentId: schema.campaign.agentId,
      retryConfig: schema.campaign.retryConfig,
      fromNumberIds: schema.campaign.fromNumberIds,
      config: schema.agentVersion.config,
    })
    .from(schema.campaign)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.campaign.agentId))
    // Left join on the pinned version: an agent with no saved version cannot be
    // called, but the campaign row should still be readable so the handler can report
    // that rather than returning "campaign not found".
    .leftJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
    .where(
      and(
        eq(schema.campaign.id, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (row === undefined) return null;

  // Defaults rather than a failure when the column is null. `retryConfigSchema`
  // parses `{}` into its documented defaults, which is what a campaign created
  // without an explicit policy should get.
  const retryParsed = retryConfigSchema.safeParse(row.retryConfig ?? {});
  const retryConfig = retryParsed.success ? retryParsed.data : retryConfigSchema.parse({});

  // An agent with no guardrails block gets the schema's defaults — 9 to 21, enabled.
  // Defaulting to *enabled* is the only defensible direction: a missing config must
  // not widen a legal constraint to 24 hours.
  const guardrailsParsed = callGuardrailsSchema.safeParse(row.config?.guardrails ?? {});
  const guardrails = guardrailsParsed.success
    ? guardrailsParsed.data
    : callGuardrailsSchema.parse({});

  const fromNumbers = await resolveFromNumbers({
    workspaceId: params.workspaceId,
    numberIds: row.fromNumberIds,
  });

  return {
    status: row.status,
    concurrency: row.concurrency,
    agentId: row.agentId,
    retryConfig,
    guardrails,
    fromNumbers,
  };
}

/**
 * Turns the campaign's number ids into E.164 strings.
 *
 * Workspace-scoped, and that filter is doing real work here rather than being
 * defensive boilerplate: `fromNumberIds` is a `jsonb` array of uuids with no foreign
 * key behind it, so nothing in the database prevents a campaign from listing another
 * tenant's number. Without the filter, a crafted campaign would place calls from a
 * number it does not own.
 */
async function resolveFromNumbers(params: {
  readonly workspaceId: string;
  readonly numberIds: readonly string[];
}): Promise<readonly string[]> {
  if (params.numberIds.length === 0) return [];

  const db = getDb();
  const rows = await db
    .select({ e164: schema.phoneNumber.e164 })
    .from(schema.phoneNumber)
    .where(
      and(
        eq(schema.phoneNumber.workspaceId, params.workspaceId),
        inArray(schema.phoneNumber.id, [...params.numberIds]),
        // A released number still has its row so historical calls resolve, but
        // dialling from one would be rejected by the carrier.
        isNull(schema.phoneNumber.releasedAt),
      ),
    );

  return rows.map((row) => row.e164);
}

/** Moves a scheduled campaign to running, only if it is still scheduled. */
async function markRunning(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.campaign)
    .set({ status: "running", startedAt: new Date() })
    .where(
      and(
        eq(schema.campaign.id, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        // Conditional, so two workers starting the same campaign do not both write
        // `startedAt` and lose the real start time.
        eq(schema.campaign.status, "scheduled"),
      ),
    );
}
