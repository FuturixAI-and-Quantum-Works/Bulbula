import { and, eq } from "drizzle-orm";
import { campaignBriefSchema, type CampaignBrief } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { log } from "../log.js";

/**
 * The brief of the campaign that placed a call: what the call is for and what to find out.
 *
 * Read once per call, when it connects. Null when the campaign has no brief, is gone, or
 * belongs to another workspace, and in each case the call goes ahead on the agent's own
 * prompt: a brief is extra guidance, and a call is worth more than the guidance.
 */
export async function loadCampaignBrief(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<CampaignBrief | null> {
  const rows = await getDb()
    .select({
      goal: schema.campaign.goal,
      fields: schema.campaign.collectFields,
      outcomes: schema.campaign.outcomes,
    })
    .from(schema.campaign)
    .where(
      and(
        eq(schema.campaign.id, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (row === undefined) return null;

  // Parsed, because a jsonb column is an external payload: a brief written by an older
  // release, or by hand, must not reach the prompt in a shape this one does not expect.
  const brief = campaignBriefSchema.safeParse(row);
  if (!brief.success) {
    log.warn("A campaign's brief did not parse, so its calls run on the agent's prompt alone.", {
      campaignId: params.campaignId,
    });
    return null;
  }
  return brief.data;
}
