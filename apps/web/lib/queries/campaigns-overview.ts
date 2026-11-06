import { and, count, eq, isNotNull, sql } from "drizzle-orm";
import type { CampaignStatus } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { liveCallCondition } from "./overview";

/**
 * What the campaigns list says about the workspace as a whole, above the rows.
 *
 * Two small reads. One counts campaigns by state, so the filter can say how many sit
 * behind each choice before it is pressed. The other answers the four questions a person
 * opening the page asks before looking at any one campaign: is anything dialling, how
 * much did it do today, how much of that was answered, and who is still waiting.
 *
 * "Today" is the workspace's calendar day, cut in SQL in the workspace's timezone. A UTC
 * day starts mid-morning for a workspace in New Zealand, and a "calls today" figure that
 * resets at 11am is a figure nobody can check against their own day.
 */

export type CampaignStatusCounts = Readonly<Record<CampaignStatus, number>> & {
  readonly all: number;
};

/** How many campaigns the workspace has in each state, and in total. */
export async function readCampaignStatusCounts(params: {
  readonly workspaceId: string;
}): Promise<CampaignStatusCounts> {
  const rows = await getDb()
    .select({ status: schema.campaign.status, total: count() })
    .from(schema.campaign)
    .where(eq(schema.campaign.workspaceId, params.workspaceId))
    .groupBy(schema.campaign.status);

  const byStatus = new Map(rows.map((row) => [row.status, row.total]));
  const of = (status: CampaignStatus): number => byStatus.get(status) ?? 0;
  return {
    draft: of("draft"),
    scheduled: of("scheduled"),
    running: of("running"),
    paused: of("paused"),
    completed: of("completed"),
    aborted: of("aborted"),
    all: rows.reduce((sum, row) => sum + row.total, 0),
  };
}

export type CampaignsToday = {
  /** Campaigns that are dialling now. */
  readonly runningCampaigns: number;
  /** Campaign calls on the line this moment, by the same rule as the Overview's live count. */
  readonly callsOnTheLine: number;
  /** Campaign calls placed since the workspace's midnight. */
  readonly placedToday: number;
  /** Of those, how many were answered and ran to completion. */
  readonly answeredToday: number;
  /** Calls placed yesterday up to this time of day, the fair figure to set today against. */
  readonly placedYesterdaySoFar: number;
  /** Contacts in running campaigns that have not been dialled yet or are waiting to retry. */
  readonly waitingContacts: number;
};

export async function readCampaignsToday(params: {
  readonly workspaceId: string;
  readonly timezone: string;
  readonly now: Date;
}): Promise<CampaignsToday> {
  const db = getDb();
  const onTheLine = liveCallCondition(params.now);

  // Midnight in the workspace's zone, as an instant. `at time zone` twice: the first turns
  // the instant into local wall-clock time so `date_trunc` cuts at local midnight, the
  // second turns that wall-clock time back into an instant.
  const startOfToday = sql`(date_trunc('day', now() at time zone ${params.timezone}) at time zone ${params.timezone})`;

  const [calls] = await db
    .select({
      placedToday: sql<number>`count(*) filter (where ${schema.call.createdAt} >= ${startOfToday})::int`,
      answeredToday: sql<number>`count(*) filter (where ${schema.call.createdAt} >= ${startOfToday} and ${schema.call.status} = 'completed')::int`,
      placedYesterdaySoFar: sql<number>`count(*) filter (where ${schema.call.createdAt} >= ${startOfToday} - interval '1 day' and ${schema.call.createdAt} < now() - interval '1 day')::int`,
      onTheLine: sql<number>`count(*) filter (where ${onTheLine})::int`,
    })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        // A campaign's calls carry its id as their batch, which is what tells them apart
        // from calls someone placed by hand.
        isNotNull(schema.call.batchId),
        sql`(${schema.call.createdAt} >= ${startOfToday} - interval '1 day' or ${onTheLine})`,
      ),
    );

  const [running] = await db
    .select({ total: count() })
    .from(schema.campaign)
    .where(
      and(
        eq(schema.campaign.workspaceId, params.workspaceId),
        eq(schema.campaign.status, "running"),
      ),
    );

  const [waiting] = await db
    .select({ total: count() })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        eq(schema.campaign.workspaceId, params.workspaceId),
        eq(schema.campaign.status, "running"),
        eq(schema.campaignContact.status, "pending"),
      ),
    );

  return {
    runningCampaigns: running?.total ?? 0,
    callsOnTheLine: calls?.onTheLine ?? 0,
    placedToday: calls?.placedToday ?? 0,
    answeredToday: calls?.answeredToday ?? 0,
    placedYesterdaySoFar: calls?.placedYesterdaySoFar ?? 0,
    waitingContacts: waiting?.total ?? 0,
  };
}
