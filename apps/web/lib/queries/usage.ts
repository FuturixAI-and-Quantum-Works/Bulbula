import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { rangeDays, type AnalyticsRange } from "../analytics-range";

/**
 * Usage, in the units the engine measures: minutes, calls, tokens and characters.
 *
 * ## Where each figure comes from
 *
 * Calls and minutes on the line, per agent and per day, come from the `daily_usage`
 * rollup the worker rewrites every five minutes, the same source the Analytics page
 * reads, so the two pages cannot disagree about a month. What a call used (caller audio
 * sent for transcription, model tokens, characters sent to the voice) and which provider
 * carried each part lives only on `call.usage`, so the provider breakdown and the audio
 * figure are summed there in SQL, bounded to the range through `call_workspace_created_idx`.
 *
 * ## Nothing here is money
 *
 * The call's usage is stored with quantities only. The rates a workspace once entered
 * live in their own table and this module never reads them.
 *
 * Days are UTC days, like the rollup. See `analytics-range.ts`.
 */

/** The four parts of a call a provider can carry. */
export const providerSlots = ["stt", "llm", "tts", "telephony"] as const;
export type ProviderSlot = (typeof providerSlots)[number];

export type UsageSummary = {
  readonly calls: number;
  /** Connected time on the line, in seconds. */
  readonly talkSeconds: number;
  /** Mean over answered calls, or null with none. */
  readonly averageSeconds: number | null;
  /** Caller audio sent for transcription, in seconds. */
  readonly audioSeconds: number;
};

export type AgentUsage = {
  readonly agentId: string;
  readonly agentName: string;
  readonly calls: number;
  readonly talkSeconds: number;
  readonly averageSeconds: number | null;
  /** Talk time on each day of the range, in the order of `rangeDays`. */
  readonly dailyTalkSeconds: readonly number[];
};

export type ProviderUsage = {
  readonly provider: string;
  readonly calls: number;
  readonly audioSeconds: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly characters: number;
  readonly lineSeconds: number;
};

export type UsageData = {
  readonly days: readonly string[];
  readonly summary: UsageSummary;
  readonly previous: UsageSummary;
  readonly agents: readonly AgentUsage[];
  readonly providers: Readonly<Record<ProviderSlot, readonly ProviderUsage[]>>;
};

/** The sum of one usage figure across calls, zero when none recorded it. */
function usageSum(key: string) {
  return sql<number>`coalesce(sum((${schema.call.usage}->>${key})::double precision), 0)`;
}

type RollupTotals = {
  readonly callCount: number;
  readonly answeredCount: number;
  readonly totalDurationSec: number;
};

function summarise(totals: RollupTotals, audioSeconds: number): UsageSummary {
  return {
    calls: totals.callCount,
    talkSeconds: totals.totalDurationSec,
    averageSeconds:
      totals.answeredCount === 0
        ? null
        : Math.round(totals.totalDurationSec / totals.answeredCount),
    audioSeconds,
  };
}

type ProviderRow = {
  readonly provider: string;
  readonly calls: number;
  readonly audioSeconds: number | string;
  readonly inputTokens: number | string;
  readonly outputTokens: number | string;
  readonly characters: number | string;
  readonly lineSeconds: number | string;
};

/** The database hands back sums as strings or numbers depending on the column, so both are read as numbers. */
function toProviders(rows: readonly ProviderRow[]): ProviderUsage[] {
  return rows.map((row) => ({
    provider: row.provider,
    calls: row.calls,
    audioSeconds: Number(row.audioSeconds),
    inputTokens: Math.round(Number(row.inputTokens)),
    outputTokens: Math.round(Number(row.outputTokens)),
    characters: Math.round(Number(row.characters)),
    lineSeconds: Number(row.lineSeconds),
  }));
}

export async function getUsage(workspaceId: string, range: AnalyticsRange): Promise<UsageData> {
  const db = getDb();
  const usage = schema.dailyUsage;
  const call = schema.call;

  const rollupWindow = and(
    eq(usage.workspaceId, workspaceId),
    gte(usage.day, range.previousStart),
    lt(usage.day, range.end),
    // A stored null-agent total row would double every sum; see `analytics.ts`.
    sql`${usage.agentId} is not null`,
  );

  const providerRows = (slot: ProviderSlot) =>
    db
      .select({
        provider: sql<string>`${call.usage}->'providers'->>${slot}`,
        calls: sql<number>`count(*)::int`,
        audioSeconds: usageSum("sttSeconds"),
        inputTokens: usageSum("llmInputTokens"),
        outputTokens: usageSum("llmOutputTokens"),
        characters: usageSum("ttsCharacters"),
        lineSeconds: usageSum("telephonySeconds"),
      })
      .from(call)
      .where(
        and(
          eq(call.workspaceId, workspaceId),
          gte(call.createdAt, range.start),
          lt(call.createdAt, range.end),
          sql`${call.usage}->'providers'->>${slot} is not null`,
        ),
      )
      .groupBy(sql`1`)
      .orderBy(desc(sql`count(*)`));

  const [dayRows, audioRows, stt, llm, tts, telephony] = await Promise.all([
    // Per agent and day across the range and the window before it: one query, split in
    // JavaScript, so the two periods cannot disagree about where the boundary is.
    db
      .select({
        day: sql<string>`to_char(${usage.day} at time zone 'UTC', 'YYYY-MM-DD')`,
        agentId: usage.agentId,
        agentName: schema.agent.name,
        callCount: sql<number>`sum(${usage.callCount})::int`,
        answeredCount: sql<number>`sum(${usage.answeredCount})::int`,
        totalDurationSec: sql<number>`sum(${usage.totalDurationSec})::int`,
      })
      .from(usage)
      // Joined on the agent's own workspace too, so a corrupted `agent_id` cannot pull
      // another workspace's agent name onto this page.
      .innerJoin(
        schema.agent,
        and(eq(schema.agent.id, usage.agentId), eq(schema.agent.workspaceId, usage.workspaceId)),
      )
      .where(rollupWindow)
      .groupBy(sql`1`, usage.agentId, schema.agent.name),

    db
      .select({
        audioSeconds: sql<number>`coalesce(sum((${call.usage}->>'sttSeconds')::double precision) filter (where ${call.createdAt} >= ${range.start}), 0)`,
        previousAudioSeconds: sql<number>`coalesce(sum((${call.usage}->>'sttSeconds')::double precision) filter (where ${call.createdAt} < ${range.start}), 0)`,
      })
      .from(call)
      .where(
        and(
          eq(call.workspaceId, workspaceId),
          gte(call.createdAt, range.previousStart),
          lt(call.createdAt, range.end),
          sql`${call.usage} is not null`,
        ),
      ),

    providerRows("stt"),
    providerRows("llm"),
    providerRows("tts"),
    providerRows("telephony"),
  ]);

  const days = rangeDays(range);
  const dayIndex = new Map(days.map((day, index) => [day, index] as const));

  const current = { callCount: 0, answeredCount: 0, totalDurationSec: 0 };
  const previous = { callCount: 0, answeredCount: 0, totalDurationSec: 0 };
  const byAgent = new Map<
    string,
    {
      agentName: string;
      callCount: number;
      answeredCount: number;
      totalDurationSec: number;
      daily: number[];
    }
  >();

  for (const row of dayRows) {
    const index = dayIndex.get(row.day);
    const totals = index === undefined ? previous : current;
    totals.callCount += row.callCount;
    totals.answeredCount += row.answeredCount;
    totals.totalDurationSec += row.totalDurationSec;
    if (index === undefined || row.agentId === null) continue;

    const agent = byAgent.get(row.agentId) ?? {
      agentName: row.agentName,
      callCount: 0,
      answeredCount: 0,
      totalDurationSec: 0,
      daily: days.map(() => 0),
    };
    agent.callCount += row.callCount;
    agent.answeredCount += row.answeredCount;
    agent.totalDurationSec += row.totalDurationSec;
    agent.daily[index] = (agent.daily[index] ?? 0) + row.totalDurationSec;
    byAgent.set(row.agentId, agent);
  }

  const agents: AgentUsage[] = [...byAgent]
    .map(([agentId, agent]) => ({
      agentId,
      agentName: agent.agentName,
      calls: agent.callCount,
      talkSeconds: agent.totalDurationSec,
      averageSeconds:
        agent.answeredCount === 0
          ? null
          : Math.round(agent.totalDurationSec / agent.answeredCount),
      dailyTalkSeconds: agent.daily,
    }))
    .toSorted((left, right) => right.talkSeconds - left.talkSeconds);

  const audio = audioRows[0];

  return {
    days,
    summary: summarise(current, Number(audio?.audioSeconds ?? 0)),
    previous: summarise(previous, Number(audio?.previousAudioSeconds ?? 0)),
    agents,
    providers: {
      stt: toProviders(stt),
      llm: toProviders(llm),
      tts: toProviders(tts),
      telephony: toProviders(telephony),
    },
  };
}
