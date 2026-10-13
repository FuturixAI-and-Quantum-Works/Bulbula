import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { callStatuses, type CallDirection, type CallStatus, type HangupReason } from "@voxai/core";
import { rangeDays, type AnalyticsRange } from "../analytics-range";

/**
 * Analytics, from two places that answer different questions.
 *
 * ## The rollup answers the totals
 *
 * Calls, answered calls and talk time per day come from `daily_usage`, which the worker
 * rewrites every five minutes. A year of history is millions of `call` rows and the
 * answer for any day but today never changes, so the totals, the sparklines and the
 * per-agent table read at most a few hundred rollup rows whatever the call volume.
 *
 * ## The call table answers what the rollup never stored
 *
 * The rollup holds counts and durations, nothing else. How calls ended, why they hung
 * up, which direction they ran and how fast the agent answered live only on `call`, so
 * those panels read it, bounded to the selected range through
 * `call_workspace_created_idx` and aggregated in SQL. Each is one grouped query over
 * the range (and the comparison window for latency), never a row-by-row read.
 *
 * ## Why the two are compared
 *
 * The rollup lags the call table by up to one worker tick. Reading both lets the page
 * say "calls exist but have not been processed" rather than reporting an empty month
 * for a workspace that took thousands of calls. See `classifyRollup`.
 *
 * ## The workspace total is derived, never stored
 *
 * Every total here is a `SUM` over per-agent rows, and a `WHERE agent_id IS NOT NULL`
 * guards each query. `usage-rollup.ts` records that a stored null-agent total once
 * doubled every sum; the guard makes that impossible instead of unlikely.
 *
 * ## Days are UTC
 *
 * Both sources are bucketed on the UTC day, the boundary the rollup writes on. See
 * `analytics-range.ts`.
 */

export type StatusCounts = Readonly<Record<CallStatus, number>>;

export type DailyPoint = {
  /** `YYYY-MM-DD`, UTC. */
  readonly day: string;
  readonly date: Date;
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
  /** From the call table, so it can differ from `callCount` while the rollup catches up. */
  readonly statusCounts: StatusCounts;
  /** Median, across the day's calls, of each call's median response time. Null with no data. */
  readonly medianResponseMs: number | null;
  /** Median, across the day's calls, of each call's 95th percentile response time. */
  readonly p95ResponseMs: number | null;
};

export type AgentTotals = {
  readonly agentId: string;
  readonly agentName: string;
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
};

export type PeriodSummary = {
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
  /** Answered over total, or null with no calls: an empty period has no rate, not a 0% one. */
  readonly answerRate: number | null;
  /** Mean over answered calls only, since a call that rang out says nothing of conversations. */
  readonly averageDurationSec: number | null;
  readonly medianResponseMs: number | null;
  readonly p95ResponseMs: number | null;
};

export type AnalyticsData = {
  readonly days: readonly DailyPoint[];
  readonly summary: PeriodSummary;
  readonly previous: PeriodSummary;
  readonly agents: readonly AgentTotals[];
  readonly statuses: readonly { readonly status: CallStatus; readonly count: number }[];
  readonly hangups: readonly { readonly reason: HangupReason; readonly count: number }[];
  readonly directions: readonly { readonly direction: CallDirection; readonly count: number }[];
};

/**
 * What the page can show for a workspace and a range.
 *
 * A union rather than a data object with flags, so the page cannot render charts for a
 * state that has none: `data` exists only where there is something to chart.
 */
export type AnalyticsView =
  | { readonly state: "workspace-empty" }
  | { readonly state: "range-empty" }
  | {
      readonly state: "unprocessed";
      /** Calls in the range that the rollup has not counted. */
      readonly liveCalls: number;
    }
  | {
      readonly state: "ready";
      readonly data: AnalyticsData;
      /** Calls in the range the rollup has not counted yet. Zero once it has caught up. */
      readonly pendingCalls: number;
      /** When the worker last wrote any rollup row for this workspace. */
      readonly lastRollupAt: Date | null;
    };

export type RollupFacts = {
  /** The workspace has at least one call, ever. */
  readonly hasAnyCall: boolean;
  /** Calls in the range, counted from the call table. */
  readonly liveCalls: number;
  /** Calls in the range, counted from the rollup. */
  readonly rolledUpCalls: number;
};

/**
 * Which of the four situations a workspace and range are in.
 *
 * The distinction the old page could not draw. "No calls" is a statement about the
 * workspace; "calls the rollup has not processed" is a statement about the worker, and
 * the fix for each is different (place a call, or wait or check the worker).
 */
export function classifyRollup(
  facts: RollupFacts,
): "workspace-empty" | "range-empty" | "unprocessed" | "ready" {
  if (facts.rolledUpCalls > 0) return "ready";
  if (facts.liveCalls > 0) return "unprocessed";
  return facts.hasAnyCall ? "range-empty" : "workspace-empty";
}

// SAFETY: built from every member of `callStatuses`, so every key of the record is present.
const emptyStatusCounts = Object.fromEntries(
  callStatuses.map((status) => [status, 0]),
) as StatusCounts;

type RollupDay = {
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
};

const emptyRollupDay: RollupDay = { callCount: 0, answeredCount: 0, totalDurationSec: 0 };

/** Percentiles come back as doubles, or null over no rows. Whole milliseconds are enough. */
function wholeMs(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Math.round(value);
}

function summarise(
  days: readonly RollupDay[],
  response: { readonly median: number | null; readonly p95: number | null },
): PeriodSummary {
  const callCount = days.reduce((sum, day) => sum + day.callCount, 0);
  const answeredCount = days.reduce((sum, day) => sum + day.answeredCount, 0);
  const totalDurationSec = days.reduce((sum, day) => sum + day.totalDurationSec, 0);
  return {
    callCount,
    answeredCount,
    totalDurationSec,
    answerRate: callCount === 0 ? null : answeredCount / callCount,
    averageDurationSec: answeredCount === 0 ? null : Math.round(totalDurationSec / answeredCount),
    medianResponseMs: wholeMs(response.median),
    p95ResponseMs: wholeMs(response.p95),
  };
}

/** `YYYY-MM-DD` of a timestamp's UTC day, as SQL, matching `daily_usage.day`'s boundary. */
const callDay = sql<string>`to_char(${schema.call.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;

export async function getAnalytics(
  workspaceId: string,
  range: AnalyticsRange,
): Promise<AnalyticsView> {
  const db = getDb();
  const usage = schema.dailyUsage;
  const call = schema.call;

  const inRangeUsage = and(
    eq(usage.workspaceId, workspaceId),
    gte(usage.day, range.start),
    lt(usage.day, range.end),
    // See the module header: a null-agent total row would double every sum.
    sql`${usage.agentId} is not null`,
  );
  const inRangeCalls = and(
    eq(call.workspaceId, workspaceId),
    gte(call.createdAt, range.start),
    lt(call.createdAt, range.end),
  );

  const [
    anyCallRows,
    usageRows,
    agentRows,
    statusRows,
    hangupRows,
    directionRows,
    dailyResponseRows,
    responseRows,
    lastRollupRows,
  ] = await Promise.all([
    db.select({ id: call.id }).from(call).where(eq(call.workspaceId, workspaceId)).limit(1),

    // Rollup, per day, across the comparison window and the range together. One query
    // and a split in JavaScript rather than two aggregates: at most twice the range in
    // rows, and the two periods cannot disagree about where the boundary is.
    db
      .select({
        day: sql<string>`to_char(${usage.day} at time zone 'UTC', 'YYYY-MM-DD')`,
        callCount: sql<number>`sum(${usage.callCount})::int`,
        answeredCount: sql<number>`sum(${usage.answeredCount})::int`,
        totalDurationSec: sql<number>`sum(${usage.totalDurationSec})::int`,
      })
      .from(usage)
      .where(
        and(
          eq(usage.workspaceId, workspaceId),
          gte(usage.day, range.previousStart),
          lt(usage.day, range.end),
          sql`${usage.agentId} is not null`,
        ),
      )
      .groupBy(sql`1`),

    db
      .select({
        agentId: usage.agentId,
        agentName: schema.agent.name,
        callCount: sql<number>`sum(${usage.callCount})::int`,
        answeredCount: sql<number>`sum(${usage.answeredCount})::int`,
        totalDurationSec: sql<number>`sum(${usage.totalDurationSec})::int`,
      })
      .from(usage)
      // Joined on the agent's own workspace as well as its id, so a corrupted
      // `agent_id` cannot pull another workspace's agent name into this panel.
      .innerJoin(
        schema.agent,
        and(eq(schema.agent.id, usage.agentId), eq(schema.agent.workspaceId, usage.workspaceId)),
      )
      .where(inRangeUsage)
      .groupBy(usage.agentId, schema.agent.name)
      .orderBy(desc(sql`sum(${usage.callCount})`)),

    db
      .select({ day: callDay, status: call.status, count: sql<number>`count(*)::int` })
      .from(call)
      .where(inRangeCalls)
      .groupBy(callDay, call.status),

    db
      .select({ reason: call.hangupReason, count: sql<number>`count(*)::int` })
      .from(call)
      .where(and(inRangeCalls, sql`${call.hangupReason} is not null`))
      .groupBy(call.hangupReason)
      .orderBy(desc(sql`count(*)`)),

    db
      .select({ direction: call.direction, count: sql<number>`count(*)::int` })
      .from(call)
      .where(inRangeCalls)
      .groupBy(call.direction)
      .orderBy(desc(sql`count(*)`)),

    // Response time per day. A median of per-call medians rather than a mean: one call
    // with a stuck provider should not drag the day's line up for everyone.
    db
      .select({
        day: callDay,
        median: sql<
          number | null
        >`percentile_cont(0.5) within group (order by ${call.medianResponseMs})`,
        p95: sql<number | null>`percentile_cont(0.5) within group (order by ${call.p95ResponseMs})`,
      })
      .from(call)
      .where(and(inRangeCalls, sql`${call.medianResponseMs} is not null`))
      .groupBy(callDay),

    // The same figures over the whole range and over the comparison window, split by a
    // FILTER so both come from one pass over the two windows.
    db
      .select({
        median: sql<
          number | null
        >`percentile_cont(0.5) within group (order by ${call.medianResponseMs}) filter (where ${call.createdAt} >= ${range.start})`,
        p95: sql<
          number | null
        >`percentile_cont(0.5) within group (order by ${call.p95ResponseMs}) filter (where ${call.createdAt} >= ${range.start})`,
        previousMedian: sql<
          number | null
        >`percentile_cont(0.5) within group (order by ${call.medianResponseMs}) filter (where ${call.createdAt} < ${range.start})`,
        previousP95: sql<
          number | null
        >`percentile_cont(0.5) within group (order by ${call.p95ResponseMs}) filter (where ${call.createdAt} < ${range.start})`,
      })
      .from(call)
      .where(
        and(
          eq(call.workspaceId, workspaceId),
          gte(call.createdAt, range.previousStart),
          lt(call.createdAt, range.end),
          sql`${call.medianResponseMs} is not null`,
        ),
      ),

    db
      .select({ at: sql<number | null>`extract(epoch from max(${usage.updatedAt}))::float8` })
      .from(usage)
      .where(eq(usage.workspaceId, workspaceId)),
  ]);

  const rollupByDay = new Map(usageRows.map((row) => [row.day, row] as const));
  const dayKeys = rangeDays(range);
  const currentRollup = dayKeys.map((day) => rollupByDay.get(day) ?? emptyRollupDay);
  const previousKeys = new Set(dayKeys);
  const previousRollup = usageRows.filter((row) => !previousKeys.has(row.day));

  const liveCalls = statusRows.reduce((sum, row) => sum + row.count, 0);
  const rolledUpCalls = currentRollup.reduce((sum, day) => sum + day.callCount, 0);

  const kind = classifyRollup({
    hasAnyCall: anyCallRows.length > 0,
    liveCalls,
    rolledUpCalls,
  });
  if (kind === "workspace-empty" || kind === "range-empty") return { state: kind };
  if (kind === "unprocessed") return { state: "unprocessed", liveCalls };

  const statusByDay = new Map<string, Record<CallStatus, number>>();
  for (const row of statusRows) {
    const counts = statusByDay.get(row.day) ?? { ...emptyStatusCounts };
    counts[row.status] += row.count;
    statusByDay.set(row.day, counts);
  }
  const responseByDay = new Map(dailyResponseRows.map((row) => [row.day, row] as const));

  const days = dayKeys.map((day): DailyPoint => {
    const rollup = rollupByDay.get(day) ?? emptyRollupDay;
    const response = responseByDay.get(day);
    return {
      day,
      date: new Date(`${day}T00:00:00Z`),
      callCount: rollup.callCount,
      answeredCount: rollup.answeredCount,
      totalDurationSec: rollup.totalDurationSec,
      statusCounts: statusByDay.get(day) ?? emptyStatusCounts,
      medianResponseMs: wholeMs(response?.median),
      p95ResponseMs: wholeMs(response?.p95),
    };
  });

  const response = responseRows[0];
  const agents: AgentTotals[] = [];
  for (const row of agentRows) {
    // `agentId` is nullable in the schema and the predicate above does not narrow it.
    // Skipped rather than asserted: a null here would be a stored total, which this
    // page must never sum.
    if (row.agentId === null) continue;
    agents.push({ ...row, agentId: row.agentId });
  }

  // `statuses` come from the call table, so they describe the calls themselves even
  // while the rollup is a tick behind.
  const statusTotals = new Map<CallStatus, number>();
  for (const row of statusRows) {
    statusTotals.set(row.status, (statusTotals.get(row.status) ?? 0) + row.count);
  }

  const hangups: { reason: HangupReason; count: number }[] = [];
  for (const row of hangupRows) {
    if (row.reason !== null) hangups.push({ reason: row.reason, count: row.count });
  }

  const lastRollupSeconds = lastRollupRows[0]?.at ?? null;

  return {
    state: "ready",
    pendingCalls: Math.max(liveCalls - rolledUpCalls, 0),
    lastRollupAt: lastRollupSeconds === null ? null : new Date(lastRollupSeconds * 1000),
    data: {
      days,
      summary: summarise(currentRollup, {
        median: response?.median ?? null,
        p95: response?.p95 ?? null,
      }),
      previous: summarise(previousRollup, {
        median: response?.previousMedian ?? null,
        p95: response?.previousP95 ?? null,
      }),
      agents,
      statuses: [...statusTotals]
        .map(([status, count]) => ({ status, count }))
        .toSorted((left, right) => right.count - left.count),
      hangups,
      directions: directionRows,
    },
  };
}
