import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { liveCallCondition } from "./overview";

/**
 * What one campaign is doing on the phone right now, and how long it has talked.
 *
 * A campaign's calls are the `call` rows whose `batch_id` is the campaign id, the same
 * link `readCampaignProgress` and the activity chart use, so every figure on the page
 * counts the same calls. Both reads are served by `call_batch_idx`.
 */

/** How many live calls are drawn before the card says "and N more". */
export const CAMPAIGN_LIVE_CALLS_SHOWN = 6;

export type CampaignLiveCall = {
  readonly id: string;
  readonly toNumber: string | null;
  /** From the contact's `name` or `first_name` column, when the list has one. */
  readonly name: string | null;
  /** When it connected, or was created if it has not connected yet. */
  readonly since: Date;
};

export type CampaignLiveCalls = {
  readonly calls: readonly CampaignLiveCall[];
  /** Every live call in the campaign, which can exceed the rows returned. */
  readonly total: number;
};

export async function readCampaignLiveCalls(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
  readonly now: Date;
}): Promise<CampaignLiveCalls> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.call.id,
      toNumber: schema.call.toNumber,
      startedAt: schema.call.startedAt,
      createdAt: schema.call.createdAt,
      variables: schema.campaignContact.variables,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(schema.call)
    // Left: the contact row points at its latest call, which is set when the dial starts.
    // A call a moment too new to be linked yet is still on the phone.
    .leftJoin(schema.campaignContact, eq(schema.campaignContact.lastCallId, schema.call.id))
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        eq(schema.call.batchId, params.campaignId),
        liveCallCondition(params.now),
      ),
    )
    .orderBy(desc(schema.call.createdAt), desc(schema.call.id))
    .limit(CAMPAIGN_LIVE_CALLS_SHOWN);

  return {
    calls: rows.map((row) => ({
      id: row.id,
      toNumber: row.toNumber,
      name: row.variables?.name ?? row.variables?.first_name ?? null,
      since: row.startedAt ?? row.createdAt,
    })),
    total: rows[0]?.total ?? 0,
  };
}

/**
 * How many calls each of these campaigns has on the line, for the bar in each list row.
 *
 * A campaign with none is absent from the map. The rule is `liveCallCondition`, the one
 * the live card and the Overview use.
 */
export async function readCampaignLiveCounts(params: {
  readonly workspaceId: string;
  readonly campaignIds: readonly string[];
  readonly now: Date;
}): Promise<ReadonlyMap<string, number>> {
  if (params.campaignIds.length === 0) return new Map();

  const rows = await getDb()
    .select({ campaignId: schema.call.batchId, total: count() })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        inArray(schema.call.batchId, [...params.campaignIds]),
        liveCallCondition(params.now),
      ),
    )
    .groupBy(schema.call.batchId);

  return new Map(
    rows.flatMap((row) => (row.campaignId === null ? [] : [[row.campaignId, row.total]])),
  );
}

/**
 * Talk time across every call the campaign placed, retries included.
 *
 * Seconds, because summing minutes would round each call. A call that never connected
 * has a duration of zero, so it adds nothing.
 */
export async function readCampaignCallSeconds(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<number> {
  const rows = await getDb()
    .select({ seconds: sql<number>`coalesce(sum(${schema.call.durationSec}), 0)::int` })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        eq(schema.call.batchId, params.campaignId),
      ),
    );
  return rows[0]?.seconds ?? 0;
}
