import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";

/**
 * How a campaign's calls were spread over time.
 *
 * Answers "is it moving, and did it stop overnight", which the progress counts cannot:
 * 600 contacts reached reads the same whether they were reached this hour or last
 * Tuesday. Served by `call_batch_idx`, the same partial index `readCampaignProgress`
 * uses for its connect rate, so it costs one more aggregate over one campaign's calls.
 *
 * Buckets are cut in the workspace's timezone, in SQL, and returned as local
 * wall-clock text. A day boundary in UTC is the middle of the afternoon for a
 * workspace in New Zealand, and a bar chart of "yesterday" that starts at 1pm is a
 * chart nobody can read against their own day.
 */

export type ActivityUnit = "hour" | "day";

export type ActivityBucket = {
  /** Local wall-clock start of the bucket, `YYYY-MM-DDTHH:MM`. */
  readonly start: string;
  /** Calls placed in the bucket, whatever their outcome. */
  readonly attempted: number;
  /** Of those, how many were answered and ran to completion. */
  readonly answered: number;
};

/** How far back each unit looks. Wide enough to show a campaign's shape, no wider. */
export const ACTIVITY_SPAN = { hour: 48, day: 30 } as const satisfies Record<ActivityUnit, number>;

const STEP_MS = { hour: 3_600_000, day: 86_400_000 } as const satisfies Record<
  ActivityUnit,
  number
>;

/**
 * Hourly for a campaign that is under three days old, daily after that. A campaign's
 * first afternoon is the hours; its third week is the days.
 */
export function chooseActivityUnit(params: {
  readonly startedAt: Date | null;
  readonly now: Date;
}): ActivityUnit {
  if (params.startedAt === null) return "hour";
  const ageMs = params.now.getTime() - params.startedAt.getTime();
  return ageMs > 3 * STEP_MS.day ? "day" : "hour";
}

export async function readCampaignActivity(params: {
  readonly workspaceId: string;
  readonly campaignId: string;
  readonly timezone: string;
  readonly unit: ActivityUnit;
  readonly now: Date;
}): Promise<readonly ActivityBucket[]> {
  const db = getDb();
  const since = new Date(params.now.getTime() - ACTIVITY_SPAN[params.unit] * STEP_MS[params.unit]);

  const rows = await db
    .select({
      start: sql<string>`to_char(date_trunc(${params.unit}, ${schema.call.createdAt} at time zone ${params.timezone}), 'YYYY-MM-DD"T"HH24:MI')`,
      attempted: sql<number>`count(*)::int`,
      answered: sql<number>`count(*) filter (where ${schema.call.status} = 'completed')::int`,
    })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        eq(schema.call.batchId, params.campaignId),
        gte(schema.call.createdAt, since),
      ),
    )
    // By position: the select expression carries its own bound parameters, so the
    // same text written again here would be a different expression to Postgres.
    .groupBy(sql`1`)
    .orderBy(sql`1`);

  return rows;
}

/** Parses `YYYY-MM-DDTHH:MM` as a UTC instant, used only as a calendar to step through. */
function toCalendar(start: string): number {
  return Date.parse(`${start}:00Z`);
}

function fromCalendar(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}

/**
 * Inserts the buckets in which nothing was placed.
 *
 * A campaign that dials 09:00 to 21:00 and rests overnight has a gap, and that gap is
 * the calling window working. Drawn without it the chart shows evening and morning
 * side by side and reads as continuous.
 */
export function fillActivityGaps(
  buckets: readonly ActivityBucket[],
  unit: ActivityUnit,
): readonly ActivityBucket[] {
  const first = buckets[0];
  const last = buckets.at(-1);
  if (first === undefined || last === undefined) return [];

  const byStart = new Map(buckets.map((bucket) => [bucket.start, bucket]));
  const filled: ActivityBucket[] = [];

  for (let at = toCalendar(first.start); at <= toCalendar(last.start); at += STEP_MS[unit]) {
    const start = fromCalendar(at);
    filled.push(byStart.get(start) ?? { start, attempted: 0, answered: 0 });
  }

  return filled;
}
