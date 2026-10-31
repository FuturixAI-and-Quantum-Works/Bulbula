import { and, asc, desc, eq, gte, ilike, inArray, lt, lte, not, or, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  callDirectionSchema,
  callStatusSchema,
  callUsageSchema,
  campaignBriefSchema,
  emptyCampaignBrief,
  hangupReasonSchema,
  scheduledCallStatusSchema,
  toolInvocationSchema,
  turnRoleSchema,
  type CampaignBrief,
  type ScheduledCallStatus,
  type CallDirection,
  type CallUsage,
  type CallStatus,
  type HangupReason,
  type JsonValue,
  type ToolInvocation,
  type TurnRole,
} from "@voxai/core";
import { z } from "zod";
import { callRanges, rangeStart } from "../date-range";
import { liveCallCondition } from "./overview";

/**
 * Reading calls.
 *
 * ## The one rule
 *
 * Every query in this file takes `workspaceId` as its first argument and puts it in
 * the `where` clause. Not as a check afterwards, not as a filter in the caller: in
 * the SQL. A call record holds a recording and a transcript of a real conversation
 * with a real person, so a query that fetches by id alone returns another
 * customer's phone calls perfectly happily, and the id in the URL is user input.
 *
 * The detail query composes the workspace filter *and* the id into one `and()`,
 * which means there is no code path that fetches a call and then decides whether
 * the caller may see it — the row either belongs to this workspace or it does not
 * exist. Every query in the dashboard scopes by the workspace in its own `where` the
 * same way; there is no separate ownership check to fall back on.
 *
 * ## Why these are functions rather than inline queries in the pages
 *
 * So the filter can be reviewed. Fourteen pages each writing their own `where`
 * clause is fourteen chances to forget the one that matters, and a missing
 * `workspaceId` is invisible in review when it is buried in a page's JSX.
 */

// ------------------------------------------------------------------ pagination

/**
 * How many rows a page of call history holds.
 *
 * Paginated in SQL, always. The table has to stay usable at ten thousand rows, and
 * the reason that works is that it never loads ten thousand rows: `limit` is in the
 * query, so the page costs the same at ten calls and at ten million. Filtering or
 * slicing in the client would mean shipping every row to the browser to show
 * fifty.
 */
export const CALLS_PAGE_SIZE = 50;

/**
 * The cursor: the `createdAt` and `id` of the last row on the previous page.
 *
 * Keyset pagination rather than `OFFSET`, for the reason `callFilterSchema`'s own
 * comment gives — call history is append-heavy and ordered by time, so an offset
 * page shifts under the reader as new calls arrive, and rows get skipped or shown
 * twice. A keyset is stable: it names a position in the ordering rather than a
 * count from the start.
 *
 * `id` is in the cursor as a tiebreak because `createdAt` is not unique. Two calls
 * placed in the same millisecond by a campaign would otherwise straddle a page
 * boundary and one of them would never be shown.
 */
const cursorSchema = z.object({
  createdAt: z.coerce.date(),
  id: z.string().uuid(),
});

export type CallsCursor = z.infer<typeof cursorSchema>;

/**
 * The cursor as a single opaque URL parameter.
 *
 * Opaque on purpose: it is a position in a result set, not a thing a user should
 * hand-edit, and encoding it as one token means a malformed value fails to parse
 * and falls back to the first page rather than half-applying.
 */
export function encodeCursor(cursor: CallsCursor): string {
  return Buffer.from(`${cursor.createdAt.toISOString()}|${cursor.id}`, "utf8").toString(
    "base64url",
  );
}

export function decodeCursor(raw: string | undefined): CallsCursor | null {
  if (raw === undefined || raw === "") return null;

  // A cursor arrives from the URL, so it is untrusted input and is parsed rather
  // than trusted. Anything unparseable means the first page, which is a safe
  // fallback — the alternative is an error page for a stale bookmark.
  let decoded: string;
  try {
    decoded = Buffer.from(raw, "base64url").toString("utf8");
  } catch {
    return null;
  }

  const separator = decoded.lastIndexOf("|");
  if (separator === -1) return null;

  const parsed = cursorSchema.safeParse({
    createdAt: decoded.slice(0, separator),
    id: decoded.slice(separator + 1),
  });
  return parsed.success ? parsed.data : null;
}

// --------------------------------------------------------------------- filters

/**
 * The filters this surface supports, parsed from the query string.
 *
 * Deliberately a subset of `callFilterSchema` from `@voxai/core` rather than that
 * schema directly. Core's version is the API contract and carries fields this
 * screen has no control for (`batchId`, `hangupReason` arrays) plus its own
 * `cursor` and `limit` shapes, and it takes `status` as an array where a
 * `<select>` submits one value. Reusing it here would mean a form that silently
 * accepts parameters it does not render, and a `limit` a user could set to 100 by
 * editing the URL.
 *
 * `catch` on every field rather than `optional` alone: a filter arriving from a
 * hand-edited or stale URL should be ignored, not 500 the page. A bad `status`
 * means "no status filter", which is what the user sees in the control too.
 */
export const callFiltersSchema = z.object({
  status: callStatusSchema.optional().catch(undefined),
  direction: callDirectionSchema.optional().catch(undefined),
  agentId: z.string().uuid().optional().catch(undefined),
  /**
   * A date preset. Resolved to a `from` instant in the workspace's timezone by the
   * page (see `rangeStart`), so the query itself only ever sees concrete dates.
   */
  range: z.enum(callRanges).optional().catch(undefined),
  /** Set by the analytics breakdown links. The filter bar has no control for it. */
  hangupReason: hangupReasonSchema.optional().catch(undefined),
  /** Inclusive lower bound on `createdAt`, as an ISO date from a date input. */
  from: z.coerce.date().optional().catch(undefined),
  to: z.coerce.date().optional().catch(undefined),
  /** Matches a phone number, a summary, or an agent name. */
  search: z.string().trim().min(1).max(200).optional().catch(undefined),
  /**
   * The "Live now" view: only the calls the live rule counts, ringing ones included, so
   * the view lists exactly the calls its count beside the label says. The log reads it
   * by leaving out the history, not as a condition of its own.
   */
  live: z.literal("now").optional().catch(undefined),
});

export type CallFilters = z.infer<typeof callFiltersSchema>;

/**
 * Next's `searchParams` flattened to one string per key.
 *
 * A query-string key can repeat — `?status=failed&status=busy` — so Next hands over
 * `string | string[] | undefined` per key. Every filter on this surface is
 * single-valued, so the first value wins and the rest are dropped.
 *
 * Done once here rather than with a `typeof` check at each read site. That is the
 * point: the shape is normalised at the boundary where the untrusted input arrives,
 * and everything downstream works with a plain `Record<string, string>` whose
 * contract is already established.
 */
export function normalizeSearchParams(
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
) {
  // The return type is inferred from this declaration rather than annotated on the
  // signature, which is the same contract without discarding the evidence the
  // compiler already has.
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) {
      flat[key] = first;
    }
  }
  return flat;
}

/**
 * Replaces a preset with the instant it starts at.
 *
 * A preset wins over a typed `from`: choosing "7 days" after typing a date means the
 * newer choice, and the filter bar clears the other when either is set, so both
 * present at once can only come from a hand-edited URL.
 */
export function applyRange(filters: CallFilters, now: Date, timeZone: string): CallFilters {
  if (filters.range === undefined) return filters;
  return { ...filters, from: rangeStart(filters.range, now, timeZone) };
}

/** Whether any filter is applied, so the empty state can offer to clear them. */
export function hasActiveFilters(filters: CallFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined);
}

// ----------------------------------------------------------------- list result

export type CallListRow = {
  readonly id: string;
  readonly status: CallStatus;
  readonly direction: CallDirection;
  readonly fromNumber: string | null;
  readonly toNumber: string | null;
  readonly agentId: string;
  readonly agentName: string;
  /**
   * The line under the agent's name: the campaign the call belongs to, or the label of
   * the workspace's number it came in on or went out from. Null when there is neither.
   */
  readonly context: string | null;
  readonly durationSec: number;
  readonly hangupReason: HangupReason | null;
  readonly hasRecording: boolean;
  /** When it connected, or was created if it has not connected yet: a live clock's start. */
  readonly since: Date;
  readonly createdAt: Date;
};

/**
 * Which part of the log a query reads.
 *
 * `live` is the calls in progress, by the same rule as the sidebar's count; `history`
 * is everything else. The log pins the first above the second, and a call is in one or
 * the other, never both, so a filter or a page boundary cannot show it twice.
 */
export type CallLogScope = "live" | "history";

export type CallListPage = {
  readonly rows: readonly CallListRow[];
  /** Cursor for the next page, or null when this is the last one. */
  readonly nextCursor: string | null;
  /** Total matching the filters, for the row count. */
  readonly total: number;
};

/**
 * Turns the filters into SQL conditions, including the workspace scope.
 *
 * One function so the list query and the count query cannot disagree about what
 * they are counting — a total computed under different conditions than the rows is
 * how "1 of 340" appears above a single-row table.
 */
function buildConditions(
  workspaceId: string,
  filters: CallFilters,
  scope: CallLogScope,
  now: Date,
) {
  // The workspace filter is first and unconditional. Everything else is optional;
  // this is not.
  const conditions = [eq(schema.call.workspaceId, workspaceId)];

  // Live calls and the rest are separate lists, so each query takes its own side of
  // the one rule the sidebar's count uses. A stranded `in_progress` row older than the
  // rule's ceiling lands in the history, where it is no longer pretending to be live.
  conditions.push(scope === "live" ? liveCallCondition(now) : not(liveCallCondition(now)));

  if (filters.status !== undefined) {
    conditions.push(eq(schema.call.status, filters.status));
  }
  if (filters.direction !== undefined) {
    conditions.push(eq(schema.call.direction, filters.direction));
  }
  if (filters.agentId !== undefined) {
    conditions.push(eq(schema.call.agentId, filters.agentId));
  }
  if (filters.hangupReason !== undefined) {
    conditions.push(eq(schema.call.hangupReason, filters.hangupReason));
  }
  if (filters.from !== undefined) {
    conditions.push(gte(schema.call.createdAt, filters.from));
  }
  if (filters.to !== undefined) {
    // The `to` field comes from a date input, which means midnight at the start of
    // the chosen day. A user picking "26 Aug" in a To field means "including the
    // whole of the 26th", so the bound is the start of the next day rather than
    // the instant they named — otherwise the filter silently excludes every call
    // on the last day of the range.
    const endOfDay = new Date(filters.to);
    endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);
    conditions.push(lt(schema.call.createdAt, endOfDay));
  }
  if (filters.search !== undefined) {
    // `ilike` with escaped wildcards, so a user typing `%` searches for a literal
    // percent sign rather than matching every row. Drizzle parameterises the
    // value, so this is not an injection risk — but an unescaped `%` is still a
    // correctness bug.
    const pattern = `%${filters.search.replace(/[\\%_]/g, "\\$&")}%`;
    const searchCondition = or(
      ilike(schema.call.fromNumber, pattern),
      ilike(schema.call.toNumber, pattern),
      ilike(schema.call.summary, pattern),
      ilike(schema.agent.name, pattern),
    );
    if (searchCondition !== undefined) {
      conditions.push(searchCondition);
    }
  }

  return and(...conditions);
}

/**
 * One page of call history, newest first.
 *
 * The ordering matches `call_workspace_created_idx`, which is declared
 * `(workspaceId, createdAt DESC)` — so the first page is an index scan with no
 * sort at all, and a filter by agent uses `call_agent_created_idx` the same way.
 * That is why the order here is not configurable: a user-chosen sort column would
 * mean a sort over the whole workspace's history.
 */
export async function listCalls(
  workspaceId: string,
  filters: CallFilters,
  cursor: CallsCursor | null,
  scope: CallLogScope,
  now: Date,
): Promise<CallListPage> {
  const db = getDb();
  const conditions = buildConditions(workspaceId, filters, scope, now);

  // The label of our own number on this call, as a subquery rather than a join: a
  // workspace that listed one number twice would otherwise return the call twice.
  const ourNumberLabel = sql<string | null>`(
    select ${schema.phoneNumber.label} from ${schema.phoneNumber}
    where ${schema.phoneNumber.workspaceId} = ${workspaceId}
      and ${schema.phoneNumber.releasedAt} is null
      and ${schema.phoneNumber.e164} = case
        when ${schema.call.direction} = 'inbound' then ${schema.call.toNumber}
        else ${schema.call.fromNumber}
      end
    limit 1
  )`;

  const keyset =
    cursor === null
      ? undefined
      : // Strictly after the cursor in the descending ordering: an earlier
        // timestamp, or the same timestamp and a smaller id. Without the tiebreak,
        // two calls sharing a millisecond straddle the page boundary and one is
        // never shown.
        or(
          lt(schema.call.createdAt, cursor.createdAt),
          and(eq(schema.call.createdAt, cursor.createdAt), lt(schema.call.id, cursor.id)),
        );

  const where = keyset === undefined ? conditions : and(conditions, keyset);

  /*
    One extra row is fetched rather than counting to decide whether a next page
    exists. `limit + 1` answers that with no second query: if the extra row came
    back there is more, and it is discarded.
  */
  const rows = await db
    .select({
      id: schema.call.id,
      status: schema.call.status,
      direction: schema.call.direction,
      fromNumber: schema.call.fromNumber,
      toNumber: schema.call.toNumber,
      agentId: schema.call.agentId,
      agentName: schema.agent.name,
      campaignName: schema.campaign.name,
      ourNumberLabel,
      durationSec: schema.call.durationSec,
      hangupReason: schema.call.hangupReason,
      recordingUrl: schema.call.recordingUrl,
      recordingStorageKey: schema.call.recordingStorageKey,
      startedAt: schema.call.startedAt,
      createdAt: schema.call.createdAt,
    })
    .from(schema.call)
    // An inner join: every call has an agent, enforced by a non-null foreign key,
    // and the join is what lets the search match an agent's name.
    .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
    // A left join, scoped to the workspace in the condition: most calls belong to no
    // campaign, and a forged `batchId` must not surface another workspace's name.
    .leftJoin(
      schema.campaign,
      and(
        eq(schema.campaign.id, schema.call.batchId),
        eq(schema.campaign.workspaceId, workspaceId),
      ),
    )
    .where(where)
    .orderBy(desc(schema.call.createdAt), desc(schema.call.id))
    .limit(CALLS_PAGE_SIZE + 1);

  // Counted separately because a keyset page cannot know the total, and the row
  // count is what tells a user whether their filter matched anything like what
  // they expected. Runs against the same conditions minus the keyset.
  const countRows = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.call)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
    .where(conditions);

  const hasMore = rows.length > CALLS_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, CALLS_PAGE_SIZE) : rows;
  const last = page.at(-1);

  return {
    rows: page.map((row) => ({
      id: row.id,
      status: row.status,
      direction: row.direction,
      fromNumber: row.fromNumber,
      toNumber: row.toNumber,
      agentId: row.agentId,
      agentName: row.agentName,
      context:
        row.direction === "web" ? "Test call" : (row.campaignName ?? row.ourNumberLabel ?? null),
      durationSec: row.durationSec,
      hangupReason: row.hangupReason,
      // Either the provider's URL or our stored copy means there is audio to
      // reach for. The detail page distinguishes them; a list only needs to know
      // whether the icon belongs in the row.
      hasRecording: row.recordingUrl !== null || row.recordingStorageKey !== null,
      since: row.startedAt ?? row.createdAt,
      createdAt: row.createdAt,
    })),
    nextCursor:
      hasMore && last !== undefined
        ? encodeCursor({ createdAt: last.createdAt, id: last.id })
        : null,
    total: countRows[0]?.total ?? 0,
  };
}

/**
 * The workspace's agents, for the filter control.
 *
 * Includes archived ones, because a call from three months ago may belong to an
 * agent since archived, and a filter that cannot name it makes those calls
 * unfilterable.
 */
export async function listAgentOptions(
  workspaceId: string,
): Promise<readonly { readonly id: string; readonly name: string }[]> {
  const db = getDb();
  return db
    .select({ id: schema.agent.id, name: schema.agent.name })
    .from(schema.agent)
    .where(eq(schema.agent.workspaceId, workspaceId))
    .orderBy(asc(schema.agent.name));
}

// --------------------------------------------------------------------- detail

export type CallTurn = {
  readonly id: string;
  readonly sequence: number;
  readonly role: TurnRole;
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly interrupted: boolean;
  readonly latency: {
    readonly transcriberMs: number;
    readonly llmMs: number;
    readonly synthesizerMs: number;
    readonly totalMs: number;
  } | null;
  readonly toolCalls: readonly ToolInvocation[];
  readonly confidence: number | null;
  readonly language: string | null;
};

export type CallDetail = {
  readonly id: string;
  readonly status: CallStatus;
  readonly direction: CallDirection;
  readonly agentId: string;
  readonly agentName: string;
  readonly agentVersion: number;
  readonly batchId: string | null;
  /** The campaign's name, so the link to it says which campaign. Null with no campaign. */
  readonly campaignName: string | null;
  readonly fromNumber: string | null;
  readonly toNumber: string | null;
  readonly durationSec: number;
  readonly ringDurationSec: number | null;
  readonly hangupReason: HangupReason | null;
  readonly errorMessage: string | null;
  readonly summary: string | null;
  readonly telephonyProvider: string;
  readonly providerCallId: string | null;
  readonly providerHangupCode: string | null;
  readonly hasRecording: boolean;
  /** True once the worker has stored our own copy, which is what can be played. */
  readonly recordingStored: boolean;
  readonly recordingBytes: number | null;
  readonly answeredByVoicemail: boolean;
  readonly turnCount: number;
  readonly userInterruptedAgent: number;
  readonly agentInterruptedUser: number;
  readonly medianResponseMs: number | null;
  readonly p95ResponseMs: number | null;
  readonly talkToListenRatio: number | null;
  readonly variables: Readonly<Record<string, string>>;
  /**
   * `JsonValue` rather than `unknown`, which is what the column is actually typed
   * as. A dictionary of `unknown` gives the caller no contract at all and forces a
   * `typeof` check at the render site; core's own JSON union is the domain type here
   * and narrows properly.
   */
  readonly extractedData: Readonly<Record<string, JsonValue>> | null;
  /** The campaign's brief, which names and formats the collected data. Empty with no campaign. */
  readonly campaignBrief: CampaignBrief;
  /** The key of the campaign outcome this call ended in, or null. */
  readonly outcome: string | null;
  /** Whether the campaign analysis has read this call yet. */
  readonly isAnalyzed: boolean;
  /** What the call used, by provider, or null on a call that never connected. */
  readonly usage: CallUsage | null;
  readonly scheduledAt: Date | null;
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
  readonly createdAt: Date;
};

/**
 * The tool calls on one turn.
 *
 * The column is `jsonb`, which is an external payload as far as the application is
 * concerned — it was written by the engine, possibly by an older version of it, and
 * nothing in the database enforces its shape. So it is parsed at this boundary with
 * core's own schema rather than asserted, per AGENTS.md §4. A malformed entry is
 * dropped instead of failing the page: a transcript is still worth reading when one
 * tool invocation cannot be decoded.
 */
function parseToolCalls(raw: readonly JsonValue[] | null): readonly ToolInvocation[] {
  if (raw === null) return [];
  const parsed: ToolInvocation[] = [];
  for (const entry of raw) {
    const result = toolInvocationSchema.safeParse(entry);
    if (result.success) parsed.push(result.data);
  }
  return parsed;
}

/** A call scheduled from the dashboard that still needs attention. */
export type UpcomingScheduledCall = {
  readonly id: string;
  readonly scheduledAt: Date;
  readonly toNumber: string;
  readonly agentName: string;
  readonly status: ScheduledCallStatus;
  readonly errorMessage: string | null;
};

/**
 * Scheduled calls not yet placed, and recent ones that could not be.
 *
 * Placed and cancelled ones leave the list: a placed call is in the history below it, and
 * a cancelled one is nothing. A failure stays for a day, so whoever scheduled it sees why.
 */
export async function listUpcomingScheduledCalls(
  workspaceId: string,
): Promise<readonly UpcomingScheduledCall[]> {
  const rows = await getDb()
    .select({
      id: schema.scheduledCall.id,
      scheduledAt: schema.scheduledCall.scheduledAt,
      toNumber: schema.scheduledCall.toNumber,
      agentName: schema.agent.name,
      status: schema.scheduledCall.status,
      errorMessage: schema.scheduledCall.errorMessage,
    })
    .from(schema.scheduledCall)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.scheduledCall.agentId))
    .where(
      and(
        eq(schema.scheduledCall.workspaceId, workspaceId),
        or(
          inArray(schema.scheduledCall.status, ["pending", "placing"]),
          and(
            eq(schema.scheduledCall.status, "failed"),
            gte(schema.scheduledCall.updatedAt, new Date(Date.now() - 86_400_000)),
          ),
        ),
      ),
    )
    .orderBy(asc(schema.scheduledCall.scheduledAt))
    .limit(50);

  return rows.flatMap((row) => {
    const status = scheduledCallStatusSchema.safeParse(row.status);
    return status.success ? [{ ...row, status: status.data }] : [];
  });
}

/**
 * One call, scoped to its workspace.
 *
 * The workspace id is in the `where` beside the call id, so there is no moment at
 * which this function holds a row it should not return. A caller that gets `null`
 * cannot tell whether the call does not exist or belongs to someone else, which is
 * the intended ambiguity — the page turns it into `notFound()` rather than a
 * "forbidden", since confirming the id exists tells the caller another workspace
 * has it.
 */
export async function getCall(workspaceId: string, callId: string): Promise<CallDetail | null> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.call.id,
      status: schema.call.status,
      direction: schema.call.direction,
      agentId: schema.call.agentId,
      agentName: schema.agent.name,
      agentVersion: schema.call.agentVersion,
      batchId: schema.call.batchId,
      campaignName: schema.campaign.name,
      fromNumber: schema.call.fromNumber,
      toNumber: schema.call.toNumber,
      durationSec: schema.call.durationSec,
      ringDurationSec: schema.call.ringDurationSec,
      hangupReason: schema.call.hangupReason,
      errorMessage: schema.call.errorMessage,
      summary: schema.call.summary,
      telephonyProvider: schema.call.telephonyProvider,
      providerCallId: schema.call.providerCallId,
      providerHangupCode: schema.call.providerHangupCode,
      recordingUrl: schema.call.recordingUrl,
      recordingStorageKey: schema.call.recordingStorageKey,
      recordingBytes: schema.call.recordingBytes,
      answeredByVoicemail: schema.call.answeredByVoicemail,
      turnCount: schema.call.turnCount,
      userInterruptedAgent: schema.call.userInterruptedAgent,
      agentInterruptedUser: schema.call.agentInterruptedUser,
      medianResponseMs: schema.call.medianResponseMs,
      p95ResponseMs: schema.call.p95ResponseMs,
      talkToListenRatio: schema.call.talkToListenRatio,
      variables: schema.call.variables,
      extractedData: schema.call.extractedData,
      outcome: schema.call.outcome,
      analyzedAt: schema.call.analyzedAt,
      usage: schema.call.usage,
      campaignGoal: schema.campaign.goal,
      campaignFields: schema.campaign.collectFields,
      campaignOutcomes: schema.campaign.outcomes,
      scheduledAt: schema.call.scheduledAt,
      startedAt: schema.call.startedAt,
      endedAt: schema.call.endedAt,
      createdAt: schema.call.createdAt,
    })
    .from(schema.call)
    .innerJoin(schema.agent, eq(schema.agent.id, schema.call.agentId))
    // A left join: most calls belong to no campaign. Scoped to the same workspace in
    // the join condition, so a stale or forged `batchId` can never surface another
    // workspace's campaign name.
    .leftJoin(
      schema.campaign,
      and(
        eq(schema.campaign.id, schema.call.batchId),
        eq(schema.campaign.workspaceId, workspaceId),
      ),
    )
    // Both predicates, in one clause. This is the line that stops one customer
    // reading another's transcript.
    .where(and(eq(schema.call.id, callId), eq(schema.call.workspaceId, workspaceId)))
    .limit(1);

  const row = rows[0];
  if (row === undefined) return null;

  // The two enum columns are `text` in Postgres with a `$type<>()` annotation,
  // which is a compile-time claim rather than a database constraint. Parsed here so
  // a value written by an older engine cannot reach a lookup table as an unknown
  // key and render a blank cell.
  const status = callStatusSchema.safeParse(row.status);
  const direction = callDirectionSchema.safeParse(row.direction);
  if (!status.success || !direction.success) return null;

  const hangup = row.hangupReason === null ? null : hangupReasonSchema.safeParse(row.hangupReason);
  // The campaign's columns are null when the call has no campaign, which the schema reads
  // as an empty brief; a brief that does not parse is shown as none.
  // A `jsonb` column written by the engine, perhaps an older one, so parsed rather than trusted.
  const usage = row.usage === null ? null : callUsageSchema.safeParse(row.usage);
  const brief = campaignBriefSchema.safeParse({
    goal: row.campaignGoal ?? undefined,
    fields: row.campaignFields ?? undefined,
    outcomes: row.campaignOutcomes ?? undefined,
  });

  return {
    id: row.id,
    status: status.data,
    direction: direction.data,
    agentId: row.agentId,
    agentName: row.agentName,
    agentVersion: row.agentVersion,
    batchId: row.batchId,
    campaignName: row.campaignName,
    fromNumber: row.fromNumber,
    toNumber: row.toNumber,
    durationSec: row.durationSec,
    ringDurationSec: row.ringDurationSec,
    hangupReason: hangup !== null && hangup.success ? hangup.data : null,
    errorMessage: row.errorMessage,
    summary: row.summary,
    telephonyProvider: row.telephonyProvider,
    providerCallId: row.providerCallId,
    providerHangupCode: row.providerHangupCode,
    hasRecording: row.recordingUrl !== null || row.recordingStorageKey !== null,
    recordingStored: row.recordingStorageKey !== null,
    recordingBytes: row.recordingBytes,
    answeredByVoicemail: row.answeredByVoicemail,
    turnCount: row.turnCount,
    userInterruptedAgent: row.userInterruptedAgent,
    agentInterruptedUser: row.agentInterruptedUser,
    medianResponseMs: row.medianResponseMs,
    p95ResponseMs: row.p95ResponseMs,
    talkToListenRatio: row.talkToListenRatio,
    variables: row.variables,
    extractedData: row.extractedData,
    campaignBrief: brief.success ? brief.data : emptyCampaignBrief,
    outcome: row.outcome,
    isAnalyzed: row.analyzedAt !== null,
    usage: usage?.success === true ? usage.data : null,
    scheduledAt: row.scheduledAt,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    createdAt: row.createdAt,
  };
}

/**
 * One call's transcript, in order.
 *
 * Scoped through a join on `call` rather than by `callId` alone. `transcriptTurn`
 * has no `workspaceId` of its own — the turn belongs to the call and the call
 * belongs to the workspace — so the only way to scope this query is to say so
 * across the join. Querying `transcriptTurn` by `callId` would return turns for any
 * workspace's call, which is the same leak as the detail query without its filter.
 *
 * Ordered by `sequence`, which is exactly what
 * `transcript_turn_call_sequence_key` covers, so this is an index scan.
 */
export async function getCallTranscript(
  workspaceId: string,
  callId: string,
): Promise<readonly CallTurn[]> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.transcriptTurn.id,
      sequence: schema.transcriptTurn.sequence,
      role: schema.transcriptTurn.role,
      text: schema.transcriptTurn.text,
      startMs: schema.transcriptTurn.startMs,
      endMs: schema.transcriptTurn.endMs,
      interrupted: schema.transcriptTurn.interrupted,
      latencyTranscriberMs: schema.transcriptTurn.latencyTranscriberMs,
      latencyLlmMs: schema.transcriptTurn.latencyLlmMs,
      latencySynthesizerMs: schema.transcriptTurn.latencySynthesizerMs,
      latencyTotalMs: schema.transcriptTurn.latencyTotalMs,
      toolCalls: schema.transcriptTurn.toolCalls,
      confidence: schema.transcriptTurn.confidence,
      language: schema.transcriptTurn.language,
    })
    .from(schema.transcriptTurn)
    .innerJoin(schema.call, eq(schema.call.id, schema.transcriptTurn.callId))
    .where(and(eq(schema.transcriptTurn.callId, callId), eq(schema.call.workspaceId, workspaceId)))
    .orderBy(asc(schema.transcriptTurn.sequence));

  const turns: CallTurn[] = [];
  for (const row of rows) {
    // `role` is a plain `text` column with no `$type<>()` annotation at all, so it
    // is genuinely `string` here and has to be narrowed before it can index a
    // lookup table. A row with a role we do not recognise is skipped rather than
    // rendered as an unstyled turn.
    const role = turnRoleSchema.safeParse(row.role);
    if (!role.success) continue;

    /*
      Latency is present only on agent turns, and all four columns are nullable
      independently. It is treated as present only when all four are non-null: a
      partial set would render a breakdown whose parts do not add up, which is
      worse than showing none. `latencyTotalMs` is the one that matters most, since
      the stages overlap and it is not their sum.

      Bound to locals rather than tested through a `hasLatency` boolean, because a
      boolean does not narrow the properties it was derived from — TypeScript
      tracks the flow of each of these four names, not the truth of a variable that
      once read them. The alternative was four non-null assertions.
    */
    const { latencyTranscriberMs, latencyLlmMs, latencySynthesizerMs, latencyTotalMs } = row;
    const latency =
      latencyTranscriberMs !== null &&
      latencyLlmMs !== null &&
      latencySynthesizerMs !== null &&
      latencyTotalMs !== null
        ? {
            transcriberMs: latencyTranscriberMs,
            llmMs: latencyLlmMs,
            synthesizerMs: latencySynthesizerMs,
            totalMs: latencyTotalMs,
          }
        : null;

    turns.push({
      id: row.id,
      sequence: row.sequence,
      role: role.data,
      text: row.text,
      startMs: row.startMs,
      endMs: row.endMs,
      interrupted: row.interrupted,
      latency,
      toolCalls: parseToolCalls(row.toolCalls),
      confidence: row.confidence,
      language: row.language,
    });
  }

  return turns;
}

/**
 * Neighbouring calls, for stepping through history without returning to the list.
 *
 * Someone auditing a campaign reads twenty transcripts in a row, and going back to
 * the list between each one loses their place. Both queries are workspace-scoped
 * and ordered against `call_workspace_created_idx`.
 */
export async function getAdjacentCalls(
  workspaceId: string,
  call: { readonly id: string; readonly createdAt: Date },
): Promise<{ readonly newer: string | null; readonly older: string | null }> {
  const db = getDb();

  const [newerRows, olderRows] = await Promise.all([
    db
      .select({ id: schema.call.id })
      .from(schema.call)
      .where(
        and(
          eq(schema.call.workspaceId, workspaceId),
          or(
            gte(schema.call.createdAt, new Date(call.createdAt.getTime() + 1)),
            and(eq(schema.call.createdAt, call.createdAt), sql`${schema.call.id} > ${call.id}`),
          ),
        ),
      )
      // Ascending, so the *nearest* newer call comes first rather than the newest
      // in the workspace.
      .orderBy(asc(schema.call.createdAt), asc(schema.call.id))
      .limit(1),
    db
      .select({ id: schema.call.id })
      .from(schema.call)
      .where(
        and(
          eq(schema.call.workspaceId, workspaceId),
          or(
            lte(schema.call.createdAt, new Date(call.createdAt.getTime() - 1)),
            and(eq(schema.call.createdAt, call.createdAt), sql`${schema.call.id} < ${call.id}`),
          ),
        ),
      )
      .orderBy(desc(schema.call.createdAt), desc(schema.call.id))
      .limit(1),
  ]);

  return {
    newer: newerRows[0]?.id ?? null,
    older: olderRows[0]?.id ?? null,
  };
}

/**
 * The peaks for a call's waveform.
 *
 * Not implemented, and returning an empty array rather than fabricating a shape.
 * `WaveformScrubber` takes precomputed peaks because decoding tens of megabytes of
 * PCM in the browser to draw a 200px graphic is work the ingest pipeline should do
 * once — but nothing writes them yet: `call` has `recordingStorageKey` and
 * `recordingBytes` and no peaks column, and `recording-fetch.ts` stores the audio
 * without analysing it.
 *
 * Generating a plausible-looking waveform here would be the wrong fix. It would
 * draw a shape that does not match the audio, which is worse than no waveform: a
 * user would scrub to a visible peak and hear silence. So the detail page renders a
 * flat scrubber that still seeks correctly, and this is where the real peaks land
 * once there is a column to read them from.
 */
export function getRecordingPeaks(): readonly number[] {
  return [];
}

/**
 * Statuses that count as reaching a person, for the answer rate.
 *
 * `completed` alone, matching what `usage-rollup.ts` writes into
 * `daily_usage.answered_count` — the analytics page reads that column, so if this
 * disagreed the two surfaces would quote different answer rates for the same day.
 */
export const ANSWERED_STATUSES = ["completed"] as const satisfies readonly CallStatus[];

/*
  `STATUS_FILTER_ORDER` deliberately does not live here. It is display vocabulary
  needed by the filter bar, which is a client component — and importing anything from
  this module pulls the Drizzle schema and the `pg` driver into the browser bundle,
  which fails the build outright. It lives in `lib/call-display.ts`, which imports
  only types.
*/
