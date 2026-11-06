import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  agentCallability,
  campaignRunKey,
  type CampaignOutcome,
  type CampaignStatus,
  type CollectField,
  type CreateCampaign,
} from "@voxai/core";
import { enqueueJob, schema, type DatabaseExecutor } from "@voxai/db";
import type { ActionResult } from "./action-result";
import { loadAgentLifecycleState } from "./agent-lifecycle";
import { copyAudienceIntoCampaign } from "./audiences";
import { canTransition, deletableCampaignStatuses, statusUpdate } from "./campaign-status";

/**
 * Campaign mutations: starting, pausing and stopping a campaign, deleting one, and
 * creating one with its contacts.
 *
 * Every function trusts the `workspaceId` it is given and scopes every query by it, so a
 * campaign, agent or number id from another tenant is simply not found. Authorising that
 * id is the caller's job, which is why nothing here may be exported from a `"use server"`
 * file: there each export is a public endpoint.
 *
 * ## Why these return a result rather than throwing
 *
 * Per `AGENTS.md` §5, an expected failure is a value. "This campaign is already
 * completed" and "the agent has no saved version" are both ordinary outcomes the form
 * has to render next to the control the user pressed, not exceptions.
 */

/** What `createCampaign` needs from the form, before validation. */
export type CreateCampaignInput = {
  readonly name: string;
  readonly agentId: string;
  readonly fromNumberIds: readonly string[];
  readonly concurrency: number;
  readonly maxRetries: number;
  readonly intervalsMinutes: readonly number[];
  readonly contacts: readonly {
    readonly toNumber: string;
    readonly variables: Readonly<Record<string, string>>;
    readonly referenceId?: string;
  }[];
  /** A saved contact list to call instead of `contacts`, which is then empty. */
  readonly audienceId: string | null;
  /** A name to keep the uploaded `contacts` under as a contact list, or null not to. */
  readonly saveListAs: string | null;
  /** What the calls are for and what to collect. Validated by `campaignBriefSchema`. */
  readonly brief: {
    readonly goal: string;
    readonly fields: readonly CollectField[];
    readonly outcomes: readonly CampaignOutcome[];
  };
  /** Start dialling immediately rather than leaving the campaign a draft. */
  readonly startNow: boolean;
};

type CampaignScope = { readonly workspaceId: string; readonly campaignId: string };

/**
 * Moves a campaign between states.
 *
 * The transition is checked twice deliberately, and the two checks are not
 * redundant: `canTransition` rejects a nonsensical move — resuming a completed
 * campaign — while the `WHERE` clause's `status` predicate makes the write itself
 * conditional, so two operators pressing Pause and Stop at the same moment cannot
 * both apply. The first update matches; the second matches nothing and reports that
 * the campaign has moved on.
 */
export async function changeCampaignStatus(
  db: DatabaseExecutor,
  params: CampaignScope & { readonly next: CampaignStatus; readonly now: Date },
): Promise<ActionResult<{ readonly status: "ok" }>> {
  const { workspaceId, campaignId, next } = params;

  // Read the current state under the workspace scope. This is also the ownership
  // check: a campaign belonging to another tenant simply is not found.
  const rows = await db
    .select({ status: schema.campaign.status, agentId: schema.campaign.agentId })
    .from(schema.campaign)
    .where(and(eq(schema.campaign.id, campaignId), eq(schema.campaign.workspaceId, workspaceId)))
    .limit(1);

  const campaign = rows[0];
  if (campaign === undefined) {
    return { status: "error", message: "That campaign no longer exists." };
  }

  if (!canTransition(campaign.status, next)) {
    const presentable = campaign.status === "completed" ? "completed" : campaign.status;
    return {
      status: "error",
      message: `This campaign is ${presentable}, so it cannot be ${next === "running" ? "started" : next === "paused" ? "paused" : "stopped"}.`,
    };
  }

  // Starting a campaign is the one transition that can fail for a reason outside the
  // campaign itself: an archived agent or one with no saved version cannot be called,
  // and the worker would dial nothing while the campaign sat in `running` looking
  // healthy.
  if (next === "running") {
    const callability = agentCallability(
      await loadAgentLifecycleState(db, { workspaceId, agentId: campaign.agentId }),
    );
    switch (callability.status) {
      case "archived":
        return {
          status: "error",
          message: "This campaign's agent has been archived, so it cannot place calls.",
        };
      case "missing":
      case "draft":
        return {
          status: "error",
          message:
            "This campaign's agent has no saved version yet, so it cannot place calls. Open the agent and save it first.",
        };
      case "callable":
        break;
    }

    const contactRows = await db
      .select({ id: schema.campaignContact.id })
      .from(schema.campaignContact)
      .where(eq(schema.campaignContact.campaignId, campaignId))
      .limit(1);

    if (contactRows.length === 0) {
      return {
        status: "error",
        message: "This campaign has no contacts. Upload a list before starting it.",
      };
    }
  }

  const updated = await db.transaction(async (tx) => {
    const written = await tx
      .update(schema.campaign)
      // Built by assignment rather than with conditional spreads. Only the timestamps
      // this transition actually sets may appear: writing `startedAt: undefined` would
      // have Drizzle omit it, but an explicit `null` would erase the real start time, and
      // a spread hides which of those is happening. Assigning keys makes it explicit.
      .set(statusUpdate({ next, from: campaign.status, now: params.now }))
      .where(
        and(
          eq(schema.campaign.id, campaignId),
          eq(schema.campaign.workspaceId, workspaceId),
          // The conditional write. Two operators acting at once cannot both apply.
          eq(schema.campaign.status, campaign.status),
        ),
      )
      .returning({ id: schema.campaign.id });

    // The scheduler would pick a running campaign up within five minutes anyway; queueing
    // the run here removes that wait. Same key as the scheduler, so the two are one job.
    if (next === "running" && written.length > 0) {
      await enqueueJob(
        tx,
        { kind: "campaign.run", payload: { workspaceId, campaignId } },
        { idempotencyKey: campaignRunKey(campaignId) },
      );
    }
    return written;
  });

  if (updated.length === 0) {
    return {
      status: "error",
      message: "Someone else changed this campaign a moment ago. Reload to see where it is now.",
    };
  }

  /*
    Aborting is the one transition that also touches the contacts.

    Without this, a stopped campaign's pending rows stay `pending` for ever — which is
    harmless for dialling, since the runner checks the campaign's status first, but it
    makes the progress figures lie: the page would show 16 contacts "waiting" on a
    campaign that will never call them. Marking them `skipped` is what makes
    "will not be called" true in the data rather than only in the status badge.

    `dialing` rows are deliberately left alone: a call is in flight at the carrier and
    the engine owns its outcome. Overwriting the row here would lose the call's result.
  */
  if (next === "aborted") {
    await db
      .update(schema.campaignContact)
      .set({ status: "skipped", nextAttemptAt: null })
      .where(
        and(
          eq(schema.campaignContact.campaignId, campaignId),
          eq(schema.campaignContact.status, "pending"),
        ),
      );
  }

  return { status: "ok" };
}

/**
 * Deletes a campaign and its contact list.
 *
 * Only from a state that cannot dial. The status predicate sits in the `DELETE`'s own
 * `WHERE`, so a campaign someone resumed a moment ago is refused rather than removed
 * from under the worker. The contacts go with it (the foreign key cascades); the calls
 * it placed stay, because a call is the audit record and keeps its transcript and
 * recording whether or not the batch that produced it still exists.
 */
export async function deleteWorkspaceCampaign(
  db: DatabaseExecutor,
  params: CampaignScope,
): Promise<ActionResult<{ readonly status: "ok" }>> {
  const deleted = await db
    .delete(schema.campaign)
    .where(
      and(
        eq(schema.campaign.id, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        inArray(schema.campaign.status, [...deletableCampaignStatuses]),
      ),
    )
    .returning({ id: schema.campaign.id });

  if (deleted.length === 0) {
    return {
      status: "error",
      message:
        "This campaign cannot be deleted right now. Stop it first if it is running, scheduled or paused, or reload if it is already gone.",
    };
  }

  return { status: "ok" };
}

/**
 * Creates a campaign and loads its contacts, from input `createCampaignSchema` already
 * parsed.
 */
export async function createWorkspaceCampaign(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly userId: string;
    readonly campaign: CreateCampaign;
    /**
     * A saved contact list to call, copied in alongside `campaign.contacts` (which is then
     * usually empty). See `copyAudienceIntoCampaign`.
     */
    readonly audienceId?: string | null;
    readonly startNow: boolean;
    readonly now: Date;
  },
): Promise<ActionResult<{ readonly status: "created"; readonly campaignId: string }>> {
  const { workspaceId, campaign, startNow } = params;
  const audienceId = params.audienceId ?? null;

  if (audienceId !== null) {
    const lists = await db
      .select({ contactCount: schema.audience.contactCount })
      .from(schema.audience)
      .where(and(eq(schema.audience.id, audienceId), eq(schema.audience.workspaceId, workspaceId)))
      .limit(1);
    if (lists[0] === undefined) {
      return { status: "error", message: "That contact list no longer exists." };
    }
    if (lists[0].contactCount === 0) {
      return { status: "error", message: "That contact list is empty." };
    }
  } else if (campaign.contacts.length === 0) {
    return { status: "error", message: "Upload a contact list or choose a saved one." };
  }

  // The agent must belong to this workspace and be callable. The workspace is checked
  // in the query rather than after it, so another tenant's agent id finds nothing.
  const callability = agentCallability(
    await loadAgentLifecycleState(db, { workspaceId, agentId: campaign.agentId }),
  );
  switch (callability.status) {
    case "missing":
    case "archived":
      return { status: "error", message: "That agent does not exist in this workspace." };
    case "draft":
      return {
        status: "error",
        message: "That agent has no saved version yet, so it cannot place calls.",
      };
    case "callable":
      break;
  }

  /*
    The numbers, verified against this workspace.

    `campaign.fromNumberIds` is a `jsonb` array with no foreign key behind it, so
    nothing in the database stops a campaign listing another tenant's number — the
    campaign runner's own comment says as much and filters on read. Verifying here as
    well means a bad id is refused at the point a person can still fix it, rather than
    silently disappearing from the rotation at dial time.
  */
  if (campaign.fromNumberIds.length > 0) {
    const numberRows = await db
      .select({ id: schema.phoneNumber.id })
      .from(schema.phoneNumber)
      .where(
        and(
          eq(schema.phoneNumber.workspaceId, workspaceId),
          inArray(schema.phoneNumber.id, [...campaign.fromNumberIds]),
          isNull(schema.phoneNumber.releasedAt),
        ),
      );

    if (numberRows.length !== campaign.fromNumberIds.length) {
      return {
        status: "error",
        message:
          "One of the selected numbers is not available in this workspace. Reload and pick again.",
      };
    }
  }

  /*
    The campaign and its contacts, in one transaction.

    A campaign row committed without its contacts is a campaign the scheduler will
    pick up and find nothing to do, then mark completed — which looks to the user like
    a campaign that ran and reached nobody. The transaction makes "exists" and "has
    its list" the same fact.
  */
  const campaignId = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(schema.campaign)
      .values({
        workspaceId,
        agentId: campaign.agentId,
        name: campaign.name,
        goal: campaign.brief.goal,
        collectFields: campaign.brief.fields,
        outcomes: campaign.brief.outcomes,
        // `draft` unless the user asked to start now. The worker only walks
        // `running` and `scheduled`, so a draft costs nothing until it is started.
        status: startNow ? "running" : "draft",
        fromNumberIds: [...campaign.fromNumberIds],
        concurrency: campaign.concurrency,
        retryConfig: campaign.retryConfig ?? null,
        startedAt: startNow ? params.now : null,
        createdBy: params.userId,
      })
      .returning({ id: schema.campaign.id });

    const row = inserted[0];
    if (row === undefined) {
      throw new Error("The campaign row was not written.");
    }

    // Batched, because a single multi-row insert of 150,000 contacts exceeds what the
    // driver will bind in one statement. Same reasoning as the knowledge ingester's
    // chunk writes.
    const BATCH = 500;
    for (let start = 0; start < campaign.contacts.length; start += BATCH) {
      const slice = campaign.contacts.slice(start, start + BATCH);
      await tx.insert(schema.campaignContact).values(
        slice.map((contact) => ({
          campaignId: row.id,
          toNumber: contact.toNumber,
          variables: contact.variables,
          referenceId: contact.referenceId ?? null,
        })),
      );
    }

    if (audienceId !== null) {
      const copied = await copyAudienceIntoCampaign(tx, {
        workspaceId,
        audienceId,
        campaignId: row.id,
      });
      // Checked non-empty above; a list emptied in between rolls the campaign back rather
      // than leaving one with nobody to call.
      if (copied === 0)
        throw new Error("The contact list was emptied while the campaign was made.");
    }

    // The scheduler would pick a running campaign up within five minutes anyway; queueing
    // the run here removes that wait. Same key as the scheduler, so the two are one job.
    if (startNow) {
      await enqueueJob(
        tx,
        { kind: "campaign.run", payload: { workspaceId, campaignId: row.id } },
        { idempotencyKey: campaignRunKey(row.id) },
      );
    }

    return row.id;
  });

  return { status: "created", campaignId };
}
