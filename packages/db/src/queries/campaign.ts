import { campaignProgressSchema, type CampaignProgress } from "@voxai/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../client";
import * as schema from "../schema";

/**
 * Campaign progress, computed rather than counted.
 *
 * `schema/campaign.ts` explains why this is a query and not a set of counter
 * columns: a counter has to be kept correct across restarts, retries, and
 * concurrent workers, and it drifts silently when any of those goes wrong. An
 * aggregate over `campaign_contact` cannot drift — it is derived from the same rows
 * the runner updates transactionally.
 *
 * ## Why this lives in `@voxai/db` rather than in the worker
 *
 * It moved here when the dashboard needed it. The worker logs progress when a
 * campaign completes and the campaigns page shows it live, and those two must agree
 * — a UI whose "connected" figure is computed differently from the one in the logs
 * is a UI nobody trusts once the two are compared. `AGENTS.md` §4 puts a shared
 * contract in `@voxai/core`, but this is a query rather than a shape, so it belongs
 * with the schema it queries.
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
 * Progress for several campaigns at once.
 *
 * The campaigns list needs a progress bar per row, and calling
 * `readCampaignProgress` per campaign would be two queries per row — twenty round
 * trips for a page of ten. These are two queries total, grouped by campaign.
 *
 * Returns a map rather than an array so the caller can look up by id without a scan,
 * and a campaign with no contacts is simply absent rather than being represented by
 * a zero row the caller has to distinguish from a real one.
 */
export async function readCampaignProgressMany(params: {
  readonly workspaceId: string;
  readonly campaignIds: readonly string[];
}): Promise<ReadonlyMap<string, CampaignProgress>> {
  if (params.campaignIds.length === 0) return new Map();

  const db = getDb();
  const ids = [...params.campaignIds];

  const contactRows = await db
    .select({
      campaignId: schema.campaignContact.campaignId,
      status: schema.campaignContact.status,
      total: sql<number>`count(*)::int`,
    })
    .from(schema.campaignContact)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignContact.campaignId))
    .where(
      and(
        // Scoped to the workspace as well as the id list, so a crafted id from
        // another tenant contributes nothing rather than that tenant's counts.
        eq(schema.campaign.workspaceId, params.workspaceId),
        // `inArray` rather than a raw `= any(...)`: Drizzle binds a JS array in a
        // template literal as a single scalar parameter, so Postgres rejects it with
        // "op ANY/ALL (array) requires array on right side". `inArray` expands the
        // list into placeholders correctly.
        inArray(schema.campaignContact.campaignId, ids),
      ),
    )
    .groupBy(schema.campaignContact.campaignId, schema.campaignContact.status);

  const callRows = await db
    .select({
      batchId: schema.call.batchId,
      attempted: sql<number>`count(*)::int`,
      answered: sql<number>`count(*) filter (where ${schema.call.status} = 'completed')::int`,
      spentMicros: sql<string>`coalesce(sum(
        ${schema.call.costTranscriberMicros} + ${schema.call.costLlmMicros} +
        ${schema.call.costSynthesizerMicros} + ${schema.call.costTelephonyMicros} +
        ${schema.call.costPlatformMicros}
      ), 0)::text`,
    })
    .from(schema.call)
    .where(and(eq(schema.call.workspaceId, params.workspaceId), inArray(schema.call.batchId, ids)))
    .groupBy(schema.call.batchId);

  const countsByCampaign = new Map<string, StatusCounts>();
  for (const row of contactRows) {
    const counts = countsByCampaign.get(row.campaignId) ?? {
      pending: 0,
      dialing: 0,
      done: 0,
      failed: 0,
      skipped: 0,
    };
    if (row.status in counts) {
      counts[row.status] = row.total;
    }
    countsByCampaign.set(row.campaignId, counts);
  }

  const callsByCampaign = new Map(
    callRows.flatMap((row) =>
      row.batchId === null
        ? []
        : [
            [
              row.batchId,
              { attempted: row.attempted, answered: row.answered, spent: row.spentMicros },
            ],
          ],
    ),
  );

  const progress = new Map<string, CampaignProgress>();
  for (const campaignId of params.campaignIds) {
    const counts = countsByCampaign.get(campaignId) ?? {
      pending: 0,
      dialing: 0,
      done: 0,
      failed: 0,
      skipped: 0,
    };
    const calls = callsByCampaign.get(campaignId);
    const attempted = calls?.attempted ?? 0;
    const answered = calls?.answered ?? 0;

    progress.set(
      campaignId,
      campaignProgressSchema.parse({
        total: counts.pending + counts.dialing + counts.done + counts.failed + counts.skipped,
        pending: counts.pending,
        dialing: counts.dialing,
        done: counts.done,
        failed: counts.failed,
        skipped: counts.skipped,
        connectRate: attempted === 0 ? 0 : answered / attempted,
        spentMicros: parseMicros(calls?.spent),
      }),
    );
  }

  return progress;
}
