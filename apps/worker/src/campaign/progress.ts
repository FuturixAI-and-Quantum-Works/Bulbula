import { campaignProgressSchema, type CampaignProgress } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { and, eq, sql } from "drizzle-orm";

/**
 * Campaign progress, computed rather than counted.
 *
 * `campaign.ts` in the schema explains why this is a query and not a set of counter
 * columns: a counter has to be kept correct across restarts, retries, and concurrent
 * workers, and it drifts silently when any of those goes wrong. An aggregate over
 * `campaign_contact` cannot drift — it is derived from the same rows the runner
 * updates transactionally.
 *
 * The cost is a `GROUP BY` over one campaign's contacts, which the
 * `campaign_contact_status_idx` on `(campaign_id, status)` serves directly.
 */

/** The status counts, before they become a `CampaignProgress`. */
type StatusCounts = {
  pending: number;
  dialing: number;
  done: number;
  failed: number;
  skipped: number;
};

/**
 * Reads a campaign's progress.
 *
 * Workspace-scoped through the join, so a campaign id belonging to another tenant
 * returns zeros rather than that tenant's numbers.
 */
export async function readCampaignProgress(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
}): Promise<CampaignProgress> {
  const db = getDb();

  const rows = await db
    .select({
      status: schema.campaignContact.status,
      total: sql<number>`count(*)::int`,
    })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        eq(schema.campaignContact.campaignId, params.campaignId),
        eq(schema.campaign.workspaceId, params.workspaceId),
      ),
    )
    .groupBy(schema.campaignContact.status);

  const counts: StatusCounts = { pending: 0, dialing: 0, done: 0, failed: 0, skipped: 0 };
  for (const row of rows) {
    // A status outside the known five would be a schema violation rather than
    // something to accommodate, so it is ignored rather than crashing progress
    // reporting for the whole campaign.
    if (row.status in counts) {
      counts[row.status] = row.total;
    }
  }

  // Cost and connect rate come from the calls, not the contacts. A contact carries no
  // money, and `done` counts contacts rather than answered calls — a contact whose
  // third attempt connected is one `done` and three attempts.
  const callStats = await db
    .select({
      attempted: sql<number>`count(*)::int`,
      answered: sql<number>`count(*) filter (where ${schema.call.status} = 'completed')::int`,
      // Summed in SQL as a bigint and cast to text, then parsed. `sum()` over
      // `bigint` returns numeric, and letting the driver hand back a float would
      // reintroduce exactly the drift micro-dollars exist to avoid.
      spentMicros: sql<string>`coalesce(sum(
        ${schema.call.costTranscriberMicros} + ${schema.call.costLlmMicros} +
        ${schema.call.costSynthesizerMicros} + ${schema.call.costTelephonyMicros} +
        ${schema.call.costPlatformMicros}
      ), 0)::text`,
    })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        eq(schema.call.batchId, params.campaignId),
      ),
    );

  const stats = callStats[0];
  const attempted = stats?.attempted ?? 0;
  const answered = stats?.answered ?? 0;

  const total = counts.pending + counts.dialing + counts.done + counts.failed + counts.skipped;

  return campaignProgressSchema.parse({
    total,
    pending: counts.pending,
    dialing: counts.dialing,
    done: counts.done,
    failed: counts.failed,
    skipped: counts.skipped,
    // Answered over attempted, per the schema. Zero rather than NaN when nothing has
    // been attempted yet, which is what a division would produce and what would then
    // fail `campaignProgressSchema`'s `min(0)`.
    connectRate: attempted === 0 ? 0 : answered / attempted,
    spentMicros: parseMicros(stats?.spentMicros),
  });
}

/**
 * Parses a micro-dollar sum that came back as text.
 *
 * `Number` rather than `BigInt` because `campaignProgressSchema.spentMicros` is a
 * `number`. Safe for this magnitude: 2^53 micro-dollars is about nine billion
 * dollars, which is the same bound `workspace.balanceMicros` relies on and documents.
 */
function parseMicros(value: string | undefined): number {
  if (value === undefined) return 0;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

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
