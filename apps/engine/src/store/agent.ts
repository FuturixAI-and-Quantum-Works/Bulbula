import { and, eq } from "drizzle-orm";
import {
  agentCallability,
  agentConfigSchema,
  appError,
  err,
  ok,
  toolSchema,
  type AgentConfig,
  type Result,
  type Tool,
} from "@voxai/core";
import { getDb, getToolSecretHeaders, schema } from "@voxai/db";
import { z } from "zod";

/**
 * Loading what a call needs to run: the pinned agent version, and its tools.
 *
 * ## Why a version is pinned rather than read live
 *
 * `agent.ts` in `@voxai/db` explains it: a call can run for twenty minutes, and if
 * someone edits the agent mid-call, "swapping a voice or a prompt mid-conversation
 * produces an agent that audibly changes personality, and a transcript that cannot be
 * explained afterwards." So a call resolves `agent.currentVersion` exactly once at setup,
 * stores that number on the call row, and every later read goes to the immutable
 * `agent_version` snapshot.
 *
 * That is also why `loadPinnedVersion` takes a version rather than looking one up: after
 * a reconnect or a restart the call already knows its version, and re-resolving it would
 * silently upgrade a conversation already in progress.
 *
 * ## Why the jsonb columns are parsed rather than trusted
 *
 * `agentVersion.config` is typed `AgentConfig` by Drizzle's `$type<>()`, which is an
 * assertion about the column, not a check on the row. `AGENTS.md` §4 requires every DB
 * JSON column to be parsed at the boundary, and here it earns its keep twice over: a row
 * written by an older release predates fields this build requires, and
 * `agentConfigSchema` fills those from its defaults rather than handing the conversation
 * loop an object with holes in it.
 */

/** Everything a call needs from the database before audio starts flowing. */
export type CallAgent = {
  readonly agentId: string;
  readonly workspaceId: string;
  readonly agentVersion: number;
  readonly config: AgentConfig;
  readonly systemPrompt: string;
  /** Per-language overrides, for a multilingual agent. */
  readonly localizedPrompts: Readonly<Record<string, string>>;
  /** Only the enabled tools, already parsed. */
  readonly tools: readonly Tool[];
};

const localizedPromptsSchema = z.record(z.string(), z.string());

/**
 * Loads one immutable agent version, with its workspace's enabled tools.
 *
 * **Workspace-scoped in the query itself**, not filtered after. `credentials.ts` spells
 * out why: "a query that fetches by provider alone and checks the workspace in
 * application code is one early `return` away from handing one customer's Twilio
 * credentials to another." The same applies to an agent's system prompt, which encodes a
 * customer's business rules.
 */
export async function loadPinnedVersion(params: {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly version: number;
}): Promise<Result<CallAgent>> {
  const db = getDb();

  const rows = await db
    .select({
      config: schema.agentVersion.config,
      systemPrompt: schema.agentVersion.systemPrompt,
      localizedPrompts: schema.agentVersion.localizedPrompts,
    })
    .from(schema.agentVersion)
    .where(
      and(
        eq(schema.agentVersion.workspaceId, params.workspaceId),
        eq(schema.agentVersion.agentId, params.agentId),
        eq(schema.agentVersion.version, params.version),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (row === undefined) {
    return err(
      appError(
        "not_found",
        `Version ${params.version} of this agent no longer exists, so the call cannot start.`,
        { details: { agentId: params.agentId, version: params.version }, retryable: false },
      ),
    );
  }

  // Parsed rather than trusted: `$type<AgentConfig>()` asserts what the column holds, it
  // does not check it. A snapshot written by an older release is missing fields this
  // build reads, and the schema's defaults are what make it runnable instead of
  // half-populated.
  const config = agentConfigSchema.safeParse(row.config);
  if (!config.success) {
    return err(
      appError(
        "invalid_state",
        "This agent's saved configuration is not valid, so the call cannot start. Open the agent and save it again.",
        {
          details: { agentId: params.agentId, version: params.version },
          retryable: false,
          cause: config.error,
        },
      ),
    );
  }

  const localized = localizedPromptsSchema.safeParse(row.localizedPrompts ?? {});

  const tools = await loadTools(params.workspaceId, config.data.toolIds);
  if (!tools.ok) return tools;

  return ok({
    agentId: params.agentId,
    workspaceId: params.workspaceId,
    agentVersion: params.version,
    config: config.data,
    systemPrompt: row.systemPrompt,
    // A malformed overrides blob falls back to none rather than failing the call: the
    // primary prompt is present and the agent can hold a conversation in its main
    // language, which beats not answering the phone.
    localizedPrompts: localized.success ? localized.data : {},
    tools: tools.value,
  });
}

/**
 * Resolves the version a new call should pin.
 *
 * Separate from `loadPinnedVersion` because it is the only moment the *current* version
 * is read. Every subsequent read in the call's life goes through the pinned number, which
 * is what makes an edit mid-call invisible to it.
 */
export async function resolveCurrentVersion(params: {
  readonly workspaceId: string;
  readonly agentId: string;
}): Promise<Result<number>> {
  const db = getDb();

  const rows = await db
    .select({ currentVersion: schema.agent.currentVersion, archivedAt: schema.agent.archivedAt })
    .from(schema.agent)
    .where(
      and(eq(schema.agent.workspaceId, params.workspaceId), eq(schema.agent.id, params.agentId)),
    )
    .limit(1);

  // The same predicate the dashboard uses to refuse a campaign, so the two cannot
  // disagree about whether an agent may take a call.
  const callability = agentCallability(rows[0]);
  switch (callability.status) {
    case "callable":
      return ok(callability.version);
    // An archived agent must not take new calls. Archiving is the soft delete that
    // exists so call history survives, and a call placed against one would be billed
    // to a customer who believes the agent is gone.
    case "archived":
    case "missing":
      return err(
        appError("not_found", "This agent does not exist, or has been archived.", {
          details: { agentId: params.agentId },
          retryable: false,
        }),
      );
    // Nullable because "an agent exists as a draft before its first save, and a draft
    // cannot be called."
    case "draft":
      return err(
        appError(
          "invalid_state",
          "This agent has never been saved, so there is no configuration to run. Save it before placing a call.",
          { details: { agentId: params.agentId }, retryable: false },
        ),
      );
  }
}

/**
 * Loads the agent's tools.
 *
 * Only the enabled ones, and only this workspace's. A disabled tool stays in the table so
 * its configuration is not lost, and offering it to the model anyway would let the agent
 * call something an operator deliberately switched off.
 *
 * A tool whose stored definition no longer parses is skipped rather than failing the
 * call. The agent loses one capability and can say it cannot do that thing; refusing the
 * whole call because one of eight tools has a stale shape is worse for the caller.
 */
async function loadTools(
  workspaceId: string,
  toolIds: readonly string[],
): Promise<Result<readonly Tool[]>> {
  if (toolIds.length === 0) return ok([]);

  const db = getDb();
  const wanted = new Set(toolIds);

  // Every tool for the workspace, then filtered in memory to the ids the config names.
  // An `inArray` would be tighter, but this table is small per workspace — tools are
  // shared across agents by design — and it keeps the workspace filter as the only
  // predicate that can be got wrong.
  const rows = await db
    .select({
      id: schema.tool.id,
      definition: schema.tool.definition,
      enabled: schema.tool.enabled,
    })
    .from(schema.tool)
    .where(eq(schema.tool.workspaceId, workspaceId));

  const tools: Tool[] = [];
  for (const row of rows) {
    if (!wanted.has(row.id) || !row.enabled) continue;
    const parsed = toolSchema.safeParse(row.definition);
    if (parsed.success) tools.push(parsed.data);
  }

  return ok(await withSecretHeaders(workspaceId, tools));
}

/**
 * The tools with each one's secret header added to its request headers.
 *
 * In memory only, for this call: the model is shown a tool's name, description and
 * parameters and never its headers, and a transcript records arguments and results, not
 * requests. The secret wins over a static header of the same name, since it is the one
 * the author entered as the secret.
 */
export async function withSecretHeaders(
  workspaceId: string,
  tools: readonly Tool[],
): Promise<readonly Tool[]> {
  const secrets = await getToolSecretHeaders({
    workspaceId,
    ids: tools.filter((tool) => tool.kind === "http").map((tool) => tool.id),
  });
  return tools.map((tool) => {
    const secret = secrets.get(tool.id);
    if (tool.kind !== "http" || secret === undefined) return tool;
    return { ...tool, http: { ...tool.http, headers: { ...tool.http.headers, ...secret } } };
  });
}
