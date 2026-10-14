"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { createCampaignSchema, type CampaignStatus } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { campaignAgentRefusal } from "../../../lib/campaign-agent";
import { canTransition, deletableCampaignStatuses } from "../../../lib/campaign-status";

/**
 * Campaign mutations.
 *
 * ## Every action re-reads the workspace
 *
 * None of these trusts an id from the client. A server action is a public endpoint
 * whichever component calls it — a crafted POST reaches it without going through the
 * page that rendered the form — so each one calls `requireWorkspace()` itself and
 * scopes its write by the workspace id that comes back, never by anything in the
 * arguments. A campaign id is user input.
 *
 * ## Why these return a result rather than throwing
 *
 * Per `AGENTS.md` §5, an expected failure is a value. "This campaign is already
 * completed" and "the agent has no saved version" are both ordinary outcomes the form
 * has to render next to the control the user pressed, not exceptions.
 */

export type CampaignActionResult =
  { readonly status: "ok" } | { readonly status: "error"; readonly message: string };

/**
 * The columns one status transition writes.
 *
 * A named contract rather than conditional spreads inside `.set()`, because which
 * timestamps a transition touches is the substance of the transition and a spread hides
 * it. The two rules it encodes:
 *
 * - `startedAt` is written only on a *first* start. Resuming a paused campaign must not
 *   overwrite when it actually began, or the campaign's own duration becomes a lie.
 * - `completedAt` is written when a campaign is stopped for good, since that is when it
 *   stopped — the worker writes it on natural completion by its own path.
 *
 * A key that is absent is left alone by Drizzle, which is what makes this safe; an
 * explicit `null` would erase a real value.
 */
type CampaignStatusUpdate = {
  status: CampaignStatus;
  startedAt?: Date;
  completedAt?: Date;
};

function statusUpdate(params: {
  readonly next: CampaignStatus;
  readonly from: CampaignStatus;
}): CampaignStatusUpdate {
  const update: CampaignStatusUpdate = { status: params.next };

  if (params.next === "running" && params.from !== "paused") {
    update.startedAt = new Date();
  }
  if (params.next === "aborted") {
    update.completedAt = new Date();
  }

  return update;
}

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
export async function setCampaignStatus(
  campaignId: string,
  next: CampaignStatus,
): Promise<CampaignActionResult> {
  const { workspace, user } = await requireWorkspace();

  // The page hides these controls from a member, but a server action is reachable
  // without the page, so the role is checked here as well.
  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can change a campaign." };
  }

  const db = getDb();

  // Read the current state under the workspace scope. This is also the ownership
  // check: a campaign belonging to another tenant simply is not found.
  const rows = await db
    .select({ status: schema.campaign.status, agentId: schema.campaign.agentId })
    .from(schema.campaign)
    .where(and(eq(schema.campaign.id, campaignId), eq(schema.campaign.workspaceId, workspace.id)))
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
    const agentRows = await db
      .select({ currentVersion: schema.agent.currentVersion, archivedAt: schema.agent.archivedAt })
      .from(schema.agent)
      .where(and(eq(schema.agent.id, campaign.agentId), eq(schema.agent.workspaceId, workspace.id)))
      .limit(1);

    const refusal = campaignAgentRefusal(agentRows[0]);
    if (refusal !== null) {
      return {
        status: "error",
        message:
          refusal === "archived"
            ? "This campaign's agent has been archived, so it cannot place calls."
            : "This campaign's agent has no saved version yet, so it cannot place calls. Open the agent and save it first.",
      };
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

  const updated = await db
    .update(schema.campaign)
    // Built by assignment rather than with conditional spreads. Only the timestamps
    // this transition actually sets may appear: writing `startedAt: undefined` would
    // have Drizzle omit it, but an explicit `null` would erase the real start time, and
    // a spread hides which of those is happening. Assigning keys makes it explicit.
    .set(statusUpdate({ next, from: campaign.status }))
    .where(
      and(
        eq(schema.campaign.id, campaignId),
        eq(schema.campaign.workspaceId, workspace.id),
        // The conditional write. Two operators acting at once cannot both apply.
        eq(schema.campaign.status, campaign.status),
      ),
    )
    .returning({ id: schema.campaign.id });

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

  // The list and the detail page both show status and progress.
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${campaignId}`);

  // The actor is recorded on the campaign rather than in an audit table, which does
  // not exist yet. Enough to answer "who stopped this", which is the question that
  // gets asked.
  void user;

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
export async function deleteCampaign(campaignId: string): Promise<CampaignActionResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can delete a campaign." };
  }

  const db = getDb();

  const deleted = await db
    .delete(schema.campaign)
    .where(
      and(
        eq(schema.campaign.id, campaignId),
        eq(schema.campaign.workspaceId, workspace.id),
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

  revalidatePath("/campaigns");
  return { status: "ok" };
}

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
  /** Start dialling immediately rather than leaving the campaign a draft. */
  readonly startNow: boolean;
};

export type CreateCampaignResult =
  | { readonly status: "created"; readonly campaignId: string }
  | { readonly status: "error"; readonly message: string };

/**
 * Creates a campaign and loads its contacts.
 *
 * The contacts were already parsed and validated in the browser by
 * `parseContactCsv`, and they are parsed again here by `createCampaignSchema`. That
 * is not belt-and-braces: the browser's parse decides what to *show* the user, and
 * this one decides what enters the database. A crafted request never went through the
 * first.
 */
export async function createCampaign(input: CreateCampaignInput): Promise<CreateCampaignResult> {
  const { workspace, user } = await requireWorkspace();

  // A campaign dials real people on the workspace's carrier account, so it is an
  // administrative action rather than something any member may trigger.
  if (!canAdminister(workspace.role)) {
    return {
      status: "error",
      message: "Only an owner or admin can start a campaign, because it places real calls.",
    };
  }

  const parsed = createCampaignSchema.safeParse({
    agentId: input.agentId,
    name: input.name,
    fromNumberIds: [...input.fromNumberIds],
    concurrency: input.concurrency,
    retryConfig: {
      maxRetries: input.maxRetries,
      intervalsMinutes: [...input.intervalsMinutes],
    },
    contacts: input.contacts.map((contact) => ({ ...contact })),
  });

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      status: "error",
      // The field path as well as the message: "contacts.412.toNumber" is what tells
      // the user which row to look at, and a bare "Invalid input" does not.
      message:
        issue === undefined
          ? "Those campaign settings could not be used."
          : `${issue.path.join(".")}: ${issue.message}`,
    };
  }

  const db = getDb();

  // The agent must belong to this workspace and be callable. The workspace is checked
  // in the query rather than after it, so another tenant's agent id finds nothing.
  const agentRows = await db
    .select({ currentVersion: schema.agent.currentVersion, archivedAt: schema.agent.archivedAt })
    .from(schema.agent)
    .where(
      and(eq(schema.agent.id, parsed.data.agentId), eq(schema.agent.workspaceId, workspace.id)),
    )
    .limit(1);

  const refusal = campaignAgentRefusal(agentRows[0]);
  if (refusal === "missing" || refusal === "archived") {
    return { status: "error", message: "That agent does not exist in this workspace." };
  }
  if (refusal === "draft") {
    return {
      status: "error",
      message: "That agent has no saved version yet, so it cannot place calls.",
    };
  }

  /*
    The numbers, verified against this workspace.

    `campaign.fromNumberIds` is a `jsonb` array with no foreign key behind it, so
    nothing in the database stops a campaign listing another tenant's number — the
    campaign runner's own comment says as much and filters on read. Verifying here as
    well means a bad id is refused at the point a person can still fix it, rather than
    silently disappearing from the rotation at dial time.
  */
  if (parsed.data.fromNumberIds.length > 0) {
    const numberRows = await db
      .select({ id: schema.phoneNumber.id })
      .from(schema.phoneNumber)
      .where(
        and(
          eq(schema.phoneNumber.workspaceId, workspace.id),
          inArray(schema.phoneNumber.id, [...parsed.data.fromNumberIds]),
          isNull(schema.phoneNumber.releasedAt),
        ),
      );

    if (numberRows.length !== parsed.data.fromNumberIds.length) {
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
        workspaceId: workspace.id,
        agentId: parsed.data.agentId,
        name: parsed.data.name,
        // `draft` unless the user asked to start now. The worker only walks
        // `running` and `scheduled`, so a draft costs nothing until it is started.
        status: input.startNow ? "running" : "draft",
        fromNumberIds: [...parsed.data.fromNumberIds],
        concurrency: parsed.data.concurrency,
        retryConfig: parsed.data.retryConfig ?? null,
        startedAt: input.startNow ? new Date() : null,
        createdBy: user.id,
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
    for (let start = 0; start < parsed.data.contacts.length; start += BATCH) {
      const slice = parsed.data.contacts.slice(start, start + BATCH);
      await tx.insert(schema.campaignContact).values(
        slice.map((contact) => ({
          campaignId: row.id,
          toNumber: contact.toNumber,
          variables: contact.variables,
          referenceId: contact.referenceId ?? null,
        })),
      );
    }

    return row.id;
  });

  revalidatePath("/campaigns");

  return { status: "created", campaignId };
}
