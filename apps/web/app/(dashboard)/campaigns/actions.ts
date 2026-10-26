"use server";

import { createCampaignSchema, type CampaignStatus } from "@voxai/core";
import { runAction } from "../../../lib/action";
import { actionError, firstIssue, type ActionResult } from "../../../lib/action-result";
import { createWorkspaceAudience } from "../../../lib/audiences";
import {
  changeCampaignStatus,
  createWorkspaceCampaign,
  deleteWorkspaceCampaign,
  type CreateCampaignInput,
} from "../../../lib/campaign-mutations";

/**
 * Campaign actions: thin adapters over `lib/campaign-mutations`.
 *
 * None of these trusts an id from the client. A server action is a public endpoint
 * whichever component calls it — a crafted POST reaches it without going through the
 * page that rendered the form — so each one runs in `runAction`, which resolves the
 * workspace from the session and checks the role, and every mutation is scoped by that
 * workspace id, never by anything in the arguments. A campaign id is user input.
 *
 * The page hides these controls from a member, but a server action is reachable
 * without the page, so the role is checked here as well.
 */

export type CampaignActionResult = ActionResult<{ readonly status: "ok" }>;

export type { CreateCampaignInput } from "../../../lib/campaign-mutations";

export type CreateCampaignResult = ActionResult<{
  readonly status: "created";
  readonly campaignId: string;
}>;

/** Moves a campaign between states. See `changeCampaignStatus`. */
export async function setCampaignStatus(
  campaignId: string,
  next: CampaignStatus,
): Promise<CampaignActionResult> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can change a campaign." },
    },
    async (context) => {
      const result = await changeCampaignStatus(context.db, {
        workspaceId: context.workspace.id,
        campaignId,
        next,
        now: new Date(),
      });
      if (result.status === "ok") {
        // The list and the detail page both show status and progress.
        context.revalidate("/campaigns");
        context.revalidate(`/campaigns/${campaignId}`);
      }
      return result;
    },
  );
}

/** Deletes a campaign and its contact list. See `deleteWorkspaceCampaign`. */
export async function deleteCampaign(campaignId: string): Promise<CampaignActionResult> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can delete a campaign." },
    },
    async (context) => {
      const result = await deleteWorkspaceCampaign(context.db, {
        workspaceId: context.workspace.id,
        campaignId,
      });
      if (result.status === "ok") context.revalidate("/campaigns");
      return result;
    },
  );
}

/**
 * Creates a campaign and loads its contacts.
 *
 * The contacts were already parsed and validated in the browser by
 * `parseContactCsv`, and they are parsed again here by `createCampaignSchema`. That
 * is not belt-and-braces: the browser's parse decides what to *show* the user, and
 * this one decides what enters the database. A crafted request never went through the
 * first.
 *
 * A campaign dials real people on the workspace's carrier account, so it is an
 * administrative action rather than something any member may trigger.
 */
export async function createCampaign(input: CreateCampaignInput): Promise<CreateCampaignResult> {
  return runAction(
    {
      role: "admin",
      denied: {
        status: "error",
        message: "Only an owner or admin can start a campaign, because it places real calls.",
      },
    },
    async (context) => {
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
        brief: {
          goal: input.brief.goal,
          fields: input.brief.fields.map((field) => ({ ...field, options: [...field.options] })),
          outcomes: input.brief.outcomes.map((outcome) => ({ ...outcome })),
        },
      });

      if (!parsed.success) {
        // The field path as well as the message: "contacts.412.toNumber" is what tells
        // the user which row to look at, and a bare "Invalid input" does not.
        return actionError(
          firstIssue(parsed.error.issues, {
            fallback: "Those campaign settings could not be used.",
            withPath: true,
          }).message,
        );
      }

      // An uploaded list the user asked to keep is saved first, as its own thing: a list
      // they wanted saved stays saved even if the campaign is then refused.
      if (input.audienceId === null && input.saveListAs !== null) {
        const saved = await createWorkspaceAudience(context.db, {
          workspaceId: context.workspace.id,
          userId: context.user.id,
          name: input.saveListAs,
          contacts: parsed.data.contacts,
        });
        if (saved.status === "error") return saved;
        context.revalidate("/audiences");
      }

      const result = await createWorkspaceCampaign(context.db, {
        workspaceId: context.workspace.id,
        userId: context.user.id,
        campaign: parsed.data,
        audienceId: input.audienceId,
        startNow: input.startNow,
        now: new Date(),
      });
      if (result.status === "created") context.revalidate("/campaigns");
      return result;
    },
  );
}
