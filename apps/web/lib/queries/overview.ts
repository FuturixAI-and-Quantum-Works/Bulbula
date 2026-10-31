import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  notInArray,
  sql,
  type SQL,
} from "drizzle-orm";
import { findProvider, type CallDirection, type CallStatus, type ProviderKind } from "@voxai/core";
import { getDb, listCredentials, schema } from "@voxai/db";
import {
  ANSWERED_STATUS,
  FAILED_STATUSES,
  NOT_ATTEMPTED_STATUSES,
  SETTLED_STATUSES,
  WINDOW_HOURS,
  buildAttentionItems,
  buildSetupSteps,
  effectiveCallStatus,
  findNumberProblems,
  groupFailures,
  liveCallCutoff,
  summariseHourlyCalls,
  type AttentionItem,
  type FailedCallRow,
  type FailingProvider,
  type HourBucket,
  type NumberRow,
  type OverviewStats,
  type SetupStep,
  type WindowLatency,
} from "../overview-metrics";

/**
 * What the Overview page reads.
 *
 * ## Why this reads `call` and not the daily rollup
 *
 * Analytics reads `daily_usage`, which is bucketed by UTC day and written once a day
 * per agent. A rolling "last 24 hours" with an hourly trend cannot be cut from day
 * buckets, so these queries go to `call`. They are bounded: every one is scoped by
 * workspace and by a 48-hour `created_at` range on `call_workspace_created_idx`, so
 * the cost follows a day or two of traffic, not the size of the history.
 *
 * Every function takes `workspaceId` first and puts it in the SQL, for the reason the
 * header of `queries/calls.ts` gives.
 */

/** How many live calls are drawn before the panel says "and N more". */
export const LIVE_CALLS_SHOWN = 8;

/** The most failed calls pulled to be grouped. Beyond this the groups are a sample. */
const FAILED_CALLS_SCANNED = 200;

const HOUR_MS = 60 * 60 * 1000;

// ------------------------------------------------------------------------- live

export type LiveCall = {
  readonly id: string;
  readonly status: Extract<CallStatus, "ringing" | "in_progress">;
  readonly direction: CallDirection;
  readonly agentId: string;
  readonly agentName: string;
  readonly fromNumber: string | null;
  readonly toNumber: string | null;
  /** When it connected, or was created if it has not connected yet. */
  readonly since: Date;
};

export type LiveCalls = {
  readonly calls: readonly LiveCall[];
  /** Every live call, which can exceed the rows returned. */
  readonly total: number;
};

/**
 * Which call rows are live, in one place so the Overview panel, the sidebar's count and
 * the agent list's "On a call" marker can never disagree: ringing or connected, and
 * young enough not to be a stranded row. It says nothing about whose the call is, so a
 * caller adds its own workspace scope.
 */
export function liveCallPredicate(now: Date): SQL {
  // A `sql` template rather than `and(...)`, which is typed as possibly undefined (it
  // drops absent conditions) and so cannot be negated with `not` in the call log.
  return sql`(${inArray(schema.call.status, ["ringing", "in_progress"])} and ${gte(
    schema.call.createdAt,
    liveCallCutoff(now),
  )})`;
}

/**
 * The same rule for a call already in hand, for the page of one call that has to choose
 * between the live screen and the finished one. It must agree with `liveCallPredicate`, or
 * a row the log files under History would open as a live call.
 */
export function isLiveCall(
  call: { readonly status: CallStatus; readonly createdAt: Date },
  now: Date,
): boolean {
  return (
    (call.status === "ringing" || call.status === "in_progress") &&
    call.createdAt.getTime() >= liveCallCutoff(now).getTime()
  );
}

function liveCallsWhere(workspaceId: string, now: Date) {
  return and(eq(schema.call.workspaceId, workspaceId), liveCallPredicate(now));
}

/**
 * How many calls are live right now, for the count beside Calls in the sidebar.
 *
 * A bare count, with none of the joins and rows `getLiveCalls` draws, because the
 * sidebar polls it every few seconds on every page.
 */
export async function countLiveCallsNow(workspaceId: string, now = new Date()): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.call)
    .where(liveCallsWhere(workspaceId, now));
  return rows[0]?.total ?? 0;
}

export async function getLiveCalls(workspaceId: string, now = new Date()): Promise<LiveCalls> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.call.id,
      status: schema.call.status,
      direction: schema.call.direction,
      agentId: schema.call.agentId,
      agentName: schema.agent.name,
      fromNumber: schema.call.fromNumber,
      toNumber: schema.call.toNumber,
      startedAt: schema.call.startedAt,
      createdAt: schema.call.createdAt,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(schema.call)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
    .where(liveCallsWhere(workspaceId, now))
    .orderBy(desc(schema.call.createdAt), desc(schema.call.id))
    .limit(LIVE_CALLS_SHOWN);

  const calls: LiveCall[] = [];
  for (const row of rows) {
    // `status` is typed as the whole enum; the predicate above narrows it at runtime
    // and this narrows it for the compiler without an assertion.
    if (row.status !== "ringing" && row.status !== "in_progress") continue;
    calls.push({
      id: row.id,
      status: row.status,
      direction: row.direction,
      agentId: row.agentId,
      agentName: row.agentName,
      fromNumber: row.fromNumber,
      toNumber: row.toNumber,
      since: row.startedAt ?? row.createdAt,
    });
  }

  return { calls, total: rows[0]?.total ?? 0 };
}

// ----------------------------------------------------------------------- recent

/** How many recent calls the home page lists before pointing at the full history. */
export const RECENT_CALLS_SHOWN = 6;

export type RecentCall = {
  readonly id: string;
  /** As shown: a call stranded past the live ceiling is reported as ended, not live. */
  readonly status: CallStatus;
  readonly direction: CallDirection;
  readonly agentId: string;
  readonly agentName: string;
  readonly fromNumber: string | null;
  readonly toNumber: string | null;
  readonly durationSec: number;
  /** The analysis's one-line summary, once the call has been analysed. */
  readonly summary: string | null;
  readonly createdAt: Date;
};

/**
 * The newest calls that are over or still going, for the "Recent calls" list.
 *
 * Calls that have not been attempted (scheduled, queued, canceled) are left out for the
 * reason `NOT_ATTEMPTED_STATUSES` gives: they are not something that happened yet. Live
 * calls stay in, since a call that has just started belongs at the top of "recent", and
 * the live panel above is where it is watched. A row stranded in `ringing` or
 * `in_progress` is listed with an ended status instead, by the rule that decides what
 * the live panel shows. A bare `LIMIT` on the workspace's `created_at` index, so it
 * costs the same however long the history is.
 */
export async function getRecentCalls(
  workspaceId: string,
  now = new Date(),
  limit = RECENT_CALLS_SHOWN,
): Promise<readonly RecentCall[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.call.id,
      status: schema.call.status,
      direction: schema.call.direction,
      agentId: schema.call.agentId,
      agentName: schema.agent.name,
      fromNumber: schema.call.fromNumber,
      toNumber: schema.call.toNumber,
      durationSec: schema.call.durationSec,
      summary: schema.call.summary,
      createdAt: schema.call.createdAt,
    })
    .from(schema.call)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
    .where(
      and(
        eq(schema.call.workspaceId, workspaceId),
        notInArray(schema.call.status, [...NOT_ATTEMPTED_STATUSES]),
      ),
    )
    .orderBy(desc(schema.call.createdAt), desc(schema.call.id))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    status: effectiveCallStatus(row.status, row.createdAt, now),
  }));
}

// ------------------------------------------------------------------------ stats

/**
 * A percentile as a whole number of milliseconds, or null when there was none.
 *
 * `Number()` because the driver may hand a `float8` back as text on some setups, and
 * rounding because a latency to a fraction of a millisecond is noise.
 */
function roundedOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

/**
 * The last 24 hours against the 24 before, with an hourly trend.
 *
 * Two queries: one grouped by hour, whose counts add up exactly, and one that takes
 * the percentile over each whole window, because a median of hourly medians is not
 * the window's median.
 *
 * Latency is `call.median_response_ms`, the per-call median the engine writes. The
 * window figure is the median of those, so every call weighs the same however many
 * turns it had. It is the "p50 latency" a reader would compare against the call page.
 */
export async function getCallStats(workspaceId: string, now = new Date()): Promise<OverviewStats> {
  const db = getDb();
  const windowMs = WINDOW_HOURS * HOUR_MS;
  const from = new Date(now.getTime() - windowMs * 2);
  const boundary = new Date(now.getTime() - windowMs);
  // Passed as ISO text and cast, so Postgres sees one `timestamptz` rather than an
  // untyped parameter it cannot do arithmetic on.
  const nowText = now.toISOString();

  const hoursAgo = sql<number>`floor(extract(epoch from (${nowText}::timestamptz - ${schema.call.createdAt})) / 3600)::int`;
  // Spread because drizzle's `inArray` wants a mutable array and these are `as const`.
  const attempted = notInArray(schema.call.status, [...NOT_ATTEMPTED_STATUSES]);
  const settled = inArray(schema.call.status, [...SETTLED_STATUSES]);
  const scope = and(
    eq(schema.call.workspaceId, workspaceId),
    gte(schema.call.createdAt, from),
    lte(schema.call.createdAt, now),
  );

  const [bucketRows, latencyRows] = await Promise.all([
    db
      .select({
        hoursAgo,
        calls: sql<number>`count(*) filter (where ${attempted})::int`,
        settled: sql<number>`count(*) filter (where ${settled})::int`,
        answered: sql<number>`count(*) filter (where ${eq(schema.call.status, ANSWERED_STATUS)})::int`,
        answeredDurationSec: sql<number>`coalesce(sum(${schema.call.durationSec}) filter (where ${eq(schema.call.status, ANSWERED_STATUS)}), 0)::int`,
        p50ResponseMs: sql<
          number | null
        >`(percentile_cont(0.5) within group (order by ${schema.call.medianResponseMs}))::float8`,
      })
      .from(schema.call)
      .where(scope)
      // Positional, because the expression carries a bound parameter and Postgres
      // treats a second copy of it as a different expression from the selected one.
      .groupBy(sql`1`),

    db
      .select({
        current: sql<
          number | null
        >`(percentile_cont(0.5) within group (order by ${schema.call.medianResponseMs}) filter (where ${gte(schema.call.createdAt, boundary)}))::float8`,
        previous: sql<
          number | null
        >`(percentile_cont(0.5) within group (order by ${schema.call.medianResponseMs}) filter (where ${sql`${schema.call.createdAt} < ${boundary}`}))::float8`,
      })
      .from(schema.call)
      .where(scope),
  ]);

  const buckets: HourBucket[] = bucketRows.map((row) => ({
    hoursAgo: row.hoursAgo,
    calls: row.calls,
    settled: row.settled,
    answered: row.answered,
    answeredDurationSec: row.answeredDurationSec,
    p50ResponseMs: roundedOrNull(row.p50ResponseMs),
  }));

  const latencyRow = latencyRows[0];
  const latency: WindowLatency = {
    current: roundedOrNull(latencyRow?.current),
    previous: roundedOrNull(latencyRow?.previous),
  };

  return summariseHourlyCalls(buckets, latency);
}

// -------------------------------------------------------------------- attention

/** Human name of a provider, falling back to its id for one the catalogue dropped. */
function providerName(kind: ProviderKind, id: string): string {
  return findProvider(kind, id)?.name ?? id;
}

function isProviderKind(kind: string): kind is ProviderKind {
  return kind === "stt" || kind === "llm" || kind === "tts" || kind === "telephony";
}

export async function getAttentionItems(
  workspaceId: string,
  now = new Date(),
): Promise<readonly AttentionItem[]> {
  const db = getDb();
  const since = new Date(now.getTime() - WINDOW_HOURS * HOUR_MS);

  const [credentials, failedRows, numberRows] = await Promise.all([
    listCredentials({ workspaceId }),

    db
      .select({
        id: schema.call.id,
        agentId: schema.call.agentId,
        agentName: schema.agent.name,
        status: schema.call.status,
        hangupReason: schema.call.hangupReason,
        errorMessage: schema.call.errorMessage,
        createdAt: schema.call.createdAt,
      })
      .from(schema.call)
      .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
      .where(
        and(
          eq(schema.call.workspaceId, workspaceId),
          inArray(schema.call.status, [...FAILED_STATUSES]),
          gte(schema.call.createdAt, since),
        ),
      )
      .orderBy(desc(schema.call.createdAt), desc(schema.call.id))
      .limit(FAILED_CALLS_SCANNED),

    db
      .select({
        id: schema.phoneNumber.id,
        e164: schema.phoneNumber.e164,
        provider: schema.phoneNumber.provider,
        voiceEnabled: schema.phoneNumber.voiceEnabled,
        inboundAgentId: schema.phoneNumber.inboundAgentId,
        agentName: schema.agent.name,
        agentCurrentVersion: schema.agent.currentVersion,
        agentArchivedAt: schema.agent.archivedAt,
      })
      .from(schema.phoneNumber)
      // Left, so a number with no agent is still a row. That is the case this exists
      // to find.
      .leftJoin(schema.agent, eq(schema.agent.id, schema.phoneNumber.inboundAgentId))
      .where(
        and(eq(schema.phoneNumber.workspaceId, workspaceId), isNull(schema.phoneNumber.releasedAt)),
      ),
  ]);

  const failingProviders: FailingProvider[] = [];
  for (const credential of credentials) {
    if (credential.lastErrorMessage === null || !isProviderKind(credential.kind)) continue;
    failingProviders.push({
      kind: credential.kind,
      provider: credential.provider,
      name: providerName(credential.kind, credential.provider),
      message: credential.lastErrorMessage,
    });
  }

  const failed: FailedCallRow[] = [];
  for (const row of failedRows) {
    failed.push({
      id: row.id,
      agentId: row.agentId,
      agentName: row.agentName,
      status: row.status,
      hangupReason: row.hangupReason,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt,
    });
  }

  const numbers: NumberRow[] = numberRows.map((row) => ({
    id: row.id,
    e164: row.e164,
    provider: row.provider,
    voiceEnabled: row.voiceEnabled,
    inboundAgentId: row.inboundAgentId,
    agentName: row.agentName,
    agentCurrentVersion: row.agentCurrentVersion,
    agentArchived: row.agentArchivedAt !== null,
  }));

  return buildAttentionItems({
    failingProviders,
    failureGroups: groupFailures(failed),
    numberProblems: findNumberProblems(
      numbers,
      new Set(credentials.map((credential) => credential.provider)),
      (id) => providerName("telephony", id),
    ),
  });
}

// ------------------------------------------------------------------------ setup

export async function getSetupSteps(workspaceId: string): Promise<readonly SetupStep[]> {
  const db = getDb();

  const [credentials, agents, numbers, calls] = await Promise.all([
    listCredentials({ workspaceId }),
    db
      .select({ id: schema.agent.id })
      .from(schema.agent)
      .where(and(eq(schema.agent.workspaceId, workspaceId), isNull(schema.agent.archivedAt)))
      .orderBy(schema.agent.createdAt)
      .limit(1),
    db
      .select({ id: schema.phoneNumber.id })
      .from(schema.phoneNumber)
      .where(
        and(eq(schema.phoneNumber.workspaceId, workspaceId), isNull(schema.phoneNumber.releasedAt)),
      )
      .limit(1),
    db
      .select({ id: schema.call.id })
      .from(schema.call)
      .where(eq(schema.call.workspaceId, workspaceId))
      .limit(1),
  ]);

  const connectedKinds = new Set<ProviderKind>();
  for (const credential of credentials) {
    // A key that failed its last check is not a connection; it is a problem, and the
    // attention list says so. Counting it here would tick a step that does not work.
    if (credential.lastErrorMessage === null && isProviderKind(credential.kind)) {
      connectedKinds.add(credential.kind);
    }
  }

  return buildSetupSteps({
    connectedKinds,
    agentCount: agents.length,
    firstAgentId: agents[0]?.id ?? null,
    numberCount: numbers.length,
    callCount: calls.length,
  });
}
