import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { AgentConfig } from "@voxai/core";
import { getDb, schema } from "@voxai/db";

/**
 * Reads for the agent screens.
 *
 * Plain async functions called from server components rather than server actions,
 * because a read has no business being a POST endpoint: every export of a
 * `"use server"` module is callable over the network by anyone with a session, and
 * a query does not need to be.
 *
 * Every query is scoped by workspace *in its own `where`* rather than filtered
 * after the fact. That is the rule these functions exist to make unmissable: an
 * agent's prompt and its phone number belong to exactly one workspace, and a query
 * that fetches by id alone returns another customer's agent perfectly happily. The
 * `workspaceId` is a required parameter of every function here for the same reason
 * — there is no overload that omits it.
 */

/** One row of the agent list. */
export type AgentListRow = {
  id: string;
  name: string;
  description: string | null;
  /** Null while the agent is a draft, which is also why it cannot take a call. */
  currentVersion: number | null;
  updatedAt: Date;
  /** The number inbound calls arrive on, when one is bound. */
  phoneNumber: string | null;
  callCount: number;
  lastCallAt: Date | null;
};

/**
 * Agents in a workspace, newest edit first, with the figures the list shows.
 *
 * Three queries stitched together in memory rather than one join, and that is the
 * load-bearing decision here. An agent can hold a phone number *and* have calls, so
 * a single query joining both tables multiplies the call aggregate by the number of
 * matching phone rows — the classic fan-out, which reports a call count that is
 * silently wrong rather than obviously broken. Aggregating separately keeps each
 * figure correct.
 *
 * Three round trips is the right cost: each is indexed, and the alternative is a
 * subquery per row.
 */
export async function listAgents(workspaceId: string): Promise<readonly AgentListRow[]> {
  const db = getDb();

  const agents = await db
    .select({
      id: schema.agent.id,
      name: schema.agent.name,
      description: schema.agent.description,
      currentVersion: schema.agent.currentVersion,
      updatedAt: schema.agent.updatedAt,
    })
    .from(schema.agent)
    // Archived agents are excluded rather than shown greyed out. They are retired,
    // and the soft delete exists to keep their call history explainable, not to
    // keep them in a list the user is choosing from.
    .where(and(eq(schema.agent.workspaceId, workspaceId), isNull(schema.agent.archivedAt)))
    // Matches `agent_workspace_updated_idx`, so the common page needs no sort.
    .orderBy(desc(schema.agent.updatedAt));

  // Nothing else to look up for an empty workspace, and two queries that would
  // each scan an index for no rows.
  if (agents.length === 0) {
    return [];
  }

  const callStats = await db
    .select({
      agentId: schema.call.agentId,
      // `::int` because Postgres `count(*)` is a bigint, which the driver hands
      // back as a string. Without the cast the list renders "12" as a string and
      // any arithmetic on it concatenates.
      callCount: sql<number>`count(*)::int`,
      // `mapWith` because drizzle's pg driver returns `timestamptz` as text and only
      // a column's decoder turns it into a Date. A bare aggregate has no column, so
      // without it the list received a string and `/agents` crashed formatting it.
      lastCallAt: sql`max(${schema.call.createdAt})`.mapWith(schema.call.createdAt),
    })
    .from(schema.call)
    .where(eq(schema.call.workspaceId, workspaceId))
    .groupBy(schema.call.agentId);

  const numbers = await db
    .select({
      agentId: schema.phoneNumber.inboundAgentId,
      e164: schema.phoneNumber.e164,
    })
    .from(schema.phoneNumber)
    .where(
      and(eq(schema.phoneNumber.workspaceId, workspaceId), isNull(schema.phoneNumber.releasedAt)),
    );

  const statsByAgent = new Map(callStats.map((row) => [row.agentId, row]));

  const numberByAgent = new Map<string, string>();
  for (const row of numbers) {
    if (row.agentId !== null) {
      numberByAgent.set(row.agentId, row.e164);
    }
  }

  return agents.map((agent) => {
    const stats = statsByAgent.get(agent.id);
    return {
      ...agent,
      phoneNumber: numberByAgent.get(agent.id) ?? null,
      // Zero rather than null for an agent that has never run: "0 calls" is a true
      // statement about the agent, unlike a blank cell which reads as unknown.
      callCount: stats?.callCount ?? 0,
      lastCallAt: stats?.lastCallAt ?? null,
    };
  });
}

/** An agent and the configuration the builder opens with. */
export type AgentDetail = {
  id: string;
  name: string;
  description: string | null;
  currentVersion: number | null;
  inboundPhoneNumberId: string | null;
  updatedAt: Date;
  /** The live version's snapshot, or null while the agent is a draft. */
  live: {
    version: number;
    /**
     * The stored snapshot. Typed as `AgentConfig` because the column declares
     * `$type<AgentConfig>()` and `saveAgent` validates with `agentConfigSchema`
     * before writing, so nothing reaches this column unparsed.
     */
    config: AgentConfig;
    systemPrompt: string;
    changeNote: string | null;
    createdAt: Date;
  } | null;
};

/**
 * One agent, with its live version's config.
 *
 * Scoped by workspace *and* id in a single `where`, so an id belonging to another
 * workspace returns nothing rather than returning a row the caller then has to
 * remember to check. The page still calls `assertWorkspaceOwns` before this, and
 * the redundancy is deliberate: this function is safe on its own.
 */
export async function getAgentDetail(
  workspaceId: string,
  agentId: string,
): Promise<AgentDetail | null> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.agent.id,
      name: schema.agent.name,
      description: schema.agent.description,
      currentVersion: schema.agent.currentVersion,
      inboundPhoneNumberId: schema.agent.inboundPhoneNumberId,
      updatedAt: schema.agent.updatedAt,
    })
    .from(schema.agent)
    .where(
      and(
        eq(schema.agent.id, agentId),
        eq(schema.agent.workspaceId, workspaceId),
        isNull(schema.agent.archivedAt),
      ),
    )
    .limit(1);

  const agent = rows[0];
  if (agent === undefined) {
    return null;
  }

  const liveVersion = agent.currentVersion;
  if (liveVersion === null) {
    // A draft: the agent exists but has never been saved, so there is no snapshot
    // to load and the builder opens on the defaults.
    return { ...agent, live: null };
  }

  const versionRows = await db
    .select({
      version: schema.agentVersion.version,
      config: schema.agentVersion.config,
      systemPrompt: schema.agentVersion.systemPrompt,
      changeNote: schema.agentVersion.changeNote,
      createdAt: schema.agentVersion.createdAt,
    })
    .from(schema.agentVersion)
    // Hits `agent_version_lookup_idx`, the same index the engine uses at call setup.
    .where(
      and(
        eq(schema.agentVersion.agentId, agentId),
        eq(schema.agentVersion.workspaceId, workspaceId),
        eq(schema.agentVersion.version, liveVersion),
      ),
    )
    .limit(1);

  return { ...agent, live: versionRows[0] ?? null };
}

/** One entry in the version history panel. */
export type AgentVersionSummary = {
  version: number;
  changeNote: string | null;
  createdAt: Date;
};

/**
 * An agent's recent versions, newest first.
 *
 * Capped rather than unbounded: an agent tuned over months accumulates hundreds of
 * versions, and the panel is for "what changed lately" rather than an audit export.
 * The config blob is deliberately not selected — this is a list of headings, and
 * pulling every snapshot to render it would fetch megabytes to show ten dates.
 */
export async function listAgentVersions(
  workspaceId: string,
  agentId: string,
  limit = 10,
): Promise<readonly AgentVersionSummary[]> {
  const db = getDb();

  return await db
    .select({
      version: schema.agentVersion.version,
      changeNote: schema.agentVersion.changeNote,
      createdAt: schema.agentVersion.createdAt,
    })
    .from(schema.agentVersion)
    .where(
      and(
        eq(schema.agentVersion.agentId, agentId),
        eq(schema.agentVersion.workspaceId, workspaceId),
      ),
    )
    .orderBy(desc(schema.agentVersion.version))
    .limit(limit);
}

/** A number the agent could answer on. */
export type PhoneNumberOption = {
  id: string;
  e164: string;
  label: string | null;
  /** The agent currently bound to it, so the picker can say it is taken. */
  inboundAgentId: string | null;
};

/**
 * Numbers in the workspace that can take inbound voice calls.
 *
 * Released numbers are excluded because they no longer route anywhere, and
 * `voiceEnabled` is checked because an SMS-only number cannot answer a call — a
 * picker offering one produces a binding that silently never rings.
 */
export async function listPhoneNumbers(workspaceId: string): Promise<readonly PhoneNumberOption[]> {
  const db = getDb();

  return await db
    .select({
      id: schema.phoneNumber.id,
      e164: schema.phoneNumber.e164,
      label: schema.phoneNumber.label,
      inboundAgentId: schema.phoneNumber.inboundAgentId,
    })
    .from(schema.phoneNumber)
    .where(
      and(
        eq(schema.phoneNumber.workspaceId, workspaceId),
        eq(schema.phoneNumber.voiceEnabled, true),
        isNull(schema.phoneNumber.releasedAt),
      ),
    )
    .orderBy(schema.phoneNumber.e164);
}

/** A tool the agent may be given. */
export type ToolOption = {
  id: string;
  name: string;
  description: string;
  kind: string;
  enabled: boolean;
};

/** Tools in the workspace, for the Tools tab's picker. */
export async function listTools(workspaceId: string): Promise<readonly ToolOption[]> {
  const db = getDb();

  return await db
    .select({
      id: schema.tool.id,
      name: schema.tool.name,
      description: schema.tool.description,
      kind: schema.tool.kind,
      enabled: schema.tool.enabled,
    })
    .from(schema.tool)
    .where(eq(schema.tool.workspaceId, workspaceId))
    .orderBy(schema.tool.name);
}

/** A knowledge base the agent may retrieve from. */
export type KnowledgeBaseOption = {
  id: string;
  name: string;
  description: string | null;
  /** `pending`, `processing`, `ready`, or `failed`. */
  status: string;
};

/**
 * Knowledge bases in the workspace.
 *
 * Every one is offered, including those still ingesting, with the status shown.
 * Hiding a `processing` base would leave the user wondering where the thing they
 * just uploaded went; showing it with its state is the honest version.
 */
export async function listKnowledgeBases(
  workspaceId: string,
): Promise<readonly KnowledgeBaseOption[]> {
  const db = getDb();

  return await db
    .select({
      id: schema.knowledgeBase.id,
      name: schema.knowledgeBase.name,
      description: schema.knowledgeBase.description,
      status: schema.knowledgeBase.status,
    })
    .from(schema.knowledgeBase)
    .where(eq(schema.knowledgeBase.workspaceId, workspaceId))
    .orderBy(schema.knowledgeBase.name);
}
