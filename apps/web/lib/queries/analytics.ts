import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import type { MicroDollars } from "@voxai/core";

/**
 * Analytics, read from the daily rollup.
 *
 * ## Why this never touches the `call` table
 *
 * A workspace with a year of history has millions of call rows. Summing them on
 * every page view is both slow and wasteful, because the answer for any day but
 * today can never change — so the worker writes `daily_usage` once per day per
 * agent and this reads that. A thirty-day range is at most a few hundred rows
 * whatever the call volume behind it.
 *
 * The cost of that choice is precision, and it is worth naming: the rollup holds
 * counts, durations, and money, and nothing else. Questions it cannot answer —
 * which hangup reasons dominate, how latency is distributed — are not on this
 * surface, rather than being answered by quietly scanning `call` and making the
 * page slow for the workspaces that most need it fast.
 *
 * ## The workspace total is derived, never stored
 *
 * `daily_usage` can hold a workspace total as an `agent_id IS NULL` row, and
 * `usage-rollup.ts` deliberately does not write one: a stored total has two sources
 * of truth and can drift from its parts. So every total here is a `SUM` over that
 * day's per-agent rows, which is what its own schema comment says to do.
 *
 * A `WHERE agent_id IS NOT NULL` guards every query anyway. If some other writer
 * ever inserts a null-agent total, these sums would silently double — the rollup's
 * own header records that this exact bug shipped once — and the guard makes that
 * impossible rather than unlikely.
 */

/** How many days the surface charts. A month reads as a trend; a week reads as noise. */
export const ANALYTICS_DAYS = 30;

export type DailyPoint = {
  /** `YYYY-MM-DD` in UTC, matching the rollup's own day boundary. */
  readonly day: string;
  readonly date: Date;
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
  readonly totalCostMicros: MicroDollars;
};

export type AgentTotals = {
  readonly agentId: string;
  readonly agentName: string;
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
  readonly totalCostMicros: MicroDollars;
};

export type AnalyticsSummary = {
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
  readonly totalCostMicros: MicroDollars;
  /** Answered over total, or null when there were no calls to take a ratio of. */
  readonly answerRate: number | null;
  /** Mean duration over *answered* calls, or null when none were answered. */
  readonly averageDurationSec: number | null;
  /** Mean cost per call, or null when there were no calls. */
  readonly averageCostMicros: MicroDollars | null;
};

export type AnalyticsData = {
  readonly days: readonly DailyPoint[];
  readonly agents: readonly AgentTotals[];
  readonly summary: AnalyticsSummary;
  /** The previous equal-length window, for the change figures. */
  readonly previous: AnalyticsSummary;
  readonly rangeStart: Date;
  readonly rangeEnd: Date;
};

/**
 * The start of the UTC day `daysAgo` days before today.
 *
 * UTC because that is the boundary `usage-rollup.ts` writes on. The rollup's own
 * comment is explicit that `daily_usage.day` is documented as the workspace's zone
 * but is in practice UTC, since one statement cannot apply a different boundary per
 * tenant. Reading it back on any other boundary would shift every bucket by a few
 * hours and misattribute the calls at each end.
 */
function utcDayStart(daysAgo: number): Date {
  const now = new Date();
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo),
  );
  return start;
}

/** A `Date` at UTC midnight as `YYYY-MM-DD`, for a stable bucket key. */
function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Totals over a window, as one aggregate query.
 *
 * Aggregated in SQL rather than by summing rows in JavaScript, for the same reason
 * the rollup itself is: Postgres can add a few hundred bigints without moving them
 * through the process, and the pattern stays correct as the window grows.
 *
 * `::text` on the money sum is load-bearing. `sum()` over `bigint` returns
 * `numeric`, which the `pg` driver hands back as a JavaScript number — a float,
 * reintroducing exactly the drift integer micro-dollars exist to prevent. Taking it
 * as text and parsing to an integer keeps the arithmetic exact. `usage-rollup.ts`
 * does the same thing for the same reason.
 */
async function summarise(workspaceId: string, from: Date, to: Date): Promise<AnalyticsSummary> {
  const db = getDb();

  const rows = await db
    .select({
      callCount: sql<number>`coalesce(sum(${schema.dailyUsage.callCount}), 0)::int`,
      answeredCount: sql<number>`coalesce(sum(${schema.dailyUsage.answeredCount}), 0)::int`,
      totalDurationSec: sql<number>`coalesce(sum(${schema.dailyUsage.totalDurationSec}), 0)::int`,
      totalCostMicros: sql<string>`coalesce(sum(${schema.dailyUsage.totalCostMicros}), 0)::text`,
    })
    .from(schema.dailyUsage)
    .where(
      and(
        eq(schema.dailyUsage.workspaceId, workspaceId),
        gte(schema.dailyUsage.day, from),
        sql`${schema.dailyUsage.day} < ${to}`,
        // See the module header: a null-agent total row would double every sum.
        sql`${schema.dailyUsage.agentId} is not null`,
      ),
    );

  const row = rows[0];
  const callCount = row?.callCount ?? 0;
  const answeredCount = row?.answeredCount ?? 0;
  const totalDurationSec = row?.totalDurationSec ?? 0;
  const parsedCost = Number.parseInt(row?.totalCostMicros ?? "0", 10);
  const totalCostMicros = Number.isSafeInteger(parsedCost) ? parsedCost : 0;

  return {
    callCount,
    answeredCount,
    totalDurationSec,
    totalCostMicros,
    // Null rather than zero when there is nothing to divide. A "0% answer rate" is
    // a claim about the agents; no calls is a claim about the range, and only the
    // second one is true.
    answerRate: callCount === 0 ? null : answeredCount / callCount,
    // Averaged over answered calls, not all calls. Including the ones that rang out
    // at zero seconds would drag the mean toward zero and describe nothing:
    // "average duration" means the length of the conversations that happened.
    averageDurationSec: answeredCount === 0 ? null : Math.round(totalDurationSec / answeredCount),
    averageCostMicros: callCount === 0 ? null : Math.round(totalCostMicros / callCount),
  };
}

/**
 * Everything the analytics surface shows.
 *
 * One function returning the whole page's data rather than four the page calls
 * separately, so the range is computed once and the summary, the chart, and the
 * per-agent table cannot end up describing different windows.
 */
export async function getAnalytics(workspaceId: string): Promise<AnalyticsData> {
  const db = getDb();

  // `ANALYTICS_DAYS - 1` so the window is thirty days *including today*, rather
  // than thirty whole days plus a partial one.
  const rangeStart = utcDayStart(ANALYTICS_DAYS - 1);
  // Exclusive upper bound at the start of tomorrow, so today's partial row is
  // included. A bound at today's midnight would silently drop today entirely,
  // which is the day someone opening this page is most likely asking about.
  const rangeEnd = utcDayStart(-1);
  const previousStart = utcDayStart(ANALYTICS_DAYS * 2 - 1);

  const [dailyRows, agentRows, summary, previous] = await Promise.all([
    // Per day, summed across agents.
    db
      .select({
        day: schema.dailyUsage.day,
        callCount: sql<number>`sum(${schema.dailyUsage.callCount})::int`,
        answeredCount: sql<number>`sum(${schema.dailyUsage.answeredCount})::int`,
        totalDurationSec: sql<number>`sum(${schema.dailyUsage.totalDurationSec})::int`,
        totalCostMicros: sql<string>`sum(${schema.dailyUsage.totalCostMicros})::text`,
      })
      .from(schema.dailyUsage)
      .where(
        and(
          eq(schema.dailyUsage.workspaceId, workspaceId),
          gte(schema.dailyUsage.day, rangeStart),
          sql`${schema.dailyUsage.day} < ${rangeEnd}`,
          sql`${schema.dailyUsage.agentId} is not null`,
        ),
      )
      .groupBy(schema.dailyUsage.day)
      // Ascending, because a chart reads left to right. The index is descending,
      // which costs a sort over at most thirty groups.
      .orderBy(asc(schema.dailyUsage.day)),

    // Per agent, summed across the window. Joined to `agent` for the name, which is
    // the only thing the rollup does not carry.
    db
      .select({
        agentId: schema.dailyUsage.agentId,
        agentName: schema.agent.name,
        callCount: sql<number>`sum(${schema.dailyUsage.callCount})::int`,
        answeredCount: sql<number>`sum(${schema.dailyUsage.answeredCount})::int`,
        totalDurationSec: sql<number>`sum(${schema.dailyUsage.totalDurationSec})::int`,
        totalCostMicros: sql<string>`sum(${schema.dailyUsage.totalCostMicros})::text`,
      })
      .from(schema.dailyUsage)
      // An inner join on the agent's own workspace as well as its id. The rollup row
      // is already workspace-scoped, so this is belt and braces — but it means a
      // corrupted `agent_id` cannot pull another workspace's agent name into this
      // table.
      .innerJoin(
        schema.agent,
        and(
          eq(schema.agent.id, schema.dailyUsage.agentId),
          eq(schema.agent.workspaceId, schema.dailyUsage.workspaceId),
        ),
      )
      .where(
        and(
          eq(schema.dailyUsage.workspaceId, workspaceId),
          gte(schema.dailyUsage.day, rangeStart),
          sql`${schema.dailyUsage.day} < ${rangeEnd}`,
          sql`${schema.dailyUsage.agentId} is not null`,
        ),
      )
      .groupBy(schema.dailyUsage.agentId, schema.agent.name)
      .orderBy(desc(sql`sum(${schema.dailyUsage.callCount})`)),

    summarise(workspaceId, rangeStart, rangeEnd),
    summarise(workspaceId, previousStart, rangeStart),
  ]);

  /*
    Every day in the range, including the ones with no rollup row.

    A chart built only from the rows that exist has no gaps and therefore lies: a
    quiet Sunday would be omitted and the line would run straight from Saturday to
    Monday as though the week were continuous. Filling the range with explicit zeros
    is what makes an empty day visible as an empty day.
  */
  const byDay = new Map(
    dailyRows.map((row) => {
      const parsed = Number.parseInt(row.totalCostMicros, 10);
      return [
        isoDay(row.day),
        {
          callCount: row.callCount,
          answeredCount: row.answeredCount,
          totalDurationSec: row.totalDurationSec,
          totalCostMicros: Number.isSafeInteger(parsed) ? parsed : 0,
        },
      ] as const;
    }),
  );

  const days: DailyPoint[] = [];
  for (let offset = ANALYTICS_DAYS - 1; offset >= 0; offset -= 1) {
    const date = utcDayStart(offset);
    const key = isoDay(date);
    const found = byDay.get(key);
    days.push({
      day: key,
      date,
      callCount: found?.callCount ?? 0,
      answeredCount: found?.answeredCount ?? 0,
      totalDurationSec: found?.totalDurationSec ?? 0,
      totalCostMicros: found?.totalCostMicros ?? 0,
    });
  }

  const agents: AgentTotals[] = [];
  for (const row of agentRows) {
    // `agentId` is nullable in the schema, and the `is not null` predicate above
    // does not narrow the type. Skipped rather than asserted: a null here would
    // mean a stored total row, which this surface must never sum.
    if (row.agentId === null) continue;
    const parsed = Number.parseInt(row.totalCostMicros, 10);
    agents.push({
      agentId: row.agentId,
      agentName: row.agentName,
      callCount: row.callCount,
      answeredCount: row.answeredCount,
      totalDurationSec: row.totalDurationSec,
      totalCostMicros: Number.isSafeInteger(parsed) ? parsed : 0,
    });
  }

  return { days, agents, summary, previous, rangeStart, rangeEnd };
}

/**
 * A change between two periods, as a signed percentage string.
 *
 * Returns null when the previous period had nothing to compare against, rather than
 * "+100%" or "∞". A workspace's first week has no previous week, and inventing a
 * change for it is a number someone will screenshot.
 */
export function formatChange(current: number, previous: number): string | null {
  if (previous === 0) return null;
  const change = ((current - previous) / previous) * 100;
  // Under half a percent reads as noise rather than movement, and rounding it to
  // "+0%" invites the question of why it is shown at all.
  if (Math.abs(change) < 0.5) return null;
  const rounded = Math.round(change);
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}
