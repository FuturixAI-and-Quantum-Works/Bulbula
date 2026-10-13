import { getDb, schema } from "@voxai/db";
import { and, eq, sql } from "drizzle-orm";

/**
 * Completing a campaign, and reading how far through it is.
 *
 * ## Where `readCampaignProgress` went
 *
 * It used to be implemented here and now lives in `@voxai/db`, re-exported below.
 * The dashboard's campaign pages need the same figures this handler logs, and two
 * implementations of "connect rate" would be two answers to the same question — a UI
 * whose number disagrees with the log line is a UI nobody trusts once someone
 * compares them. It sits in `@voxai/db` rather than `@voxai/core` because it is a
 * query rather than a shape, so it belongs with the schema it reads.
 *
 * `completeCampaignIfFinished` stays here: it is a state transition the worker owns,
 * and nothing in the dashboard should be able to mark a campaign complete as a side
 * effect of rendering a page.
 */

export { readCampaignProgress } from "@voxai/db";

/**
 * Marks a campaign completed once nothing is left to dial.
 *
 * Conditional on the campaign still being `running`, which is what makes this safe to
 * call from several workers finishing their last contact at the same time: the first
 * update matches, the rest match nothing. It also means a campaign a user paused
 * mid-flight is not silently completed out from under them.
 */
export async function completeCampaignIfFinished(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<boolean> {
  const db = getDb();

  const updated = await db
    .update(schema.campaign)
    .set({ status: "completed", completedAt: new Date() })
    .where(
      and(
        eq(schema.campaign.id, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
        eq(schema.campaign.status, "running"),
        // The guard that makes this correct rather than racy: the campaign is only
        // completed if no contact is still pending or dialing, evaluated inside the
        // same statement as the update. Checking with a separate `SELECT` first would
        // leave a window where a contact is claimed between the two.
        sql`not exists (
          select 1 from campaign_contact
          where campaign_contact.campaign_id = ${params.campaignId}
            and campaign_contact.status in ('pending', 'dialing')
        )`,
      ),
    )
    .returning({ id: schema.campaign.id });

  return updated.length > 0;
}
