import { and, desc, eq, isNull, like } from "drizzle-orm";
import {
  isBindableAgent,
  runnableAgentConfigSchema,
  type AgentConfig,
  type AgentLifecycleState,
} from "@voxai/core";
import { isUniqueViolation, schema, type DatabaseExecutor } from "@voxai/db";
import type { ActionResult, FormActionResult } from "./action-result";
import { copyNameStem, pickCopyName } from "./agent-copy-name";

/**
 * The agent's lifecycle: creating and copying, appending versions, reverting, archiving,
 * and which number rings it.
 *
 * This module owns those rules. The server actions in `agents/actions.ts` and
 * `numbers/actions.ts` are thin adapters over it: they resolve the session, check what
 * role they need, and map these results onto the messages the UI shows.
 *
 * Every function trusts the `workspaceId` it is given and scopes every query by it.
 * Authorising that id is the caller's job, which is why nothing here may ever be
 * exported from a `"use server"` file: there each export is a public endpoint, and a
 * client could pass any workspace id it liked.
 *
 * Each takes a `DatabaseExecutor`, so it runs on the client or inside a caller's
 * transaction unchanged.
 */

type AgentScope = { readonly workspaceId: string; readonly agentId: string };

/** The two columns callability reads, or undefined when the agent is not in this workspace. */
export async function loadAgentLifecycleState(
  db: DatabaseExecutor,
  scope: AgentScope,
): Promise<AgentLifecycleState | undefined> {
  // No archivedAt filter: the predicate has to see an archived agent to say so.
  const rows = await db
    .select({
      archivedAt: schema.agent.archivedAt,
      currentVersion: schema.agent.currentVersion,
    })
    .from(schema.agent)
    .where(and(eq(schema.agent.id, scope.agentId), eq(schema.agent.workspaceId, scope.workspaceId)))
    .limit(1);
  return rows[0];
}

// ------------------------------------------------------------ create and copy

/**
 * A duplicate agent name arrives as a unique violation on this index. Caught rather than
 * pre-queried because a check-then-insert has a race the index closes anyway: two tabs
 * saving the same new name would both pass a prior lookup.
 */
export const AGENT_NAME_INDEX = "agent_workspace_name_key";

/**
 * Creates an agent with no version, from a name and description the caller parsed.
 *
 * Deliberately not "create with the default config". `agent.currentVersion` is
 * nullable precisely so an agent can exist as a draft before its first save, and a
 * draft cannot take a call — which is the honest state for an agent whose voice
 * has not been chosen yet. Writing a version here would mean either inventing a
 * voice id or writing a config that `agentConfigSchema` rejects, since
 * `defaultAgentConfig.synthesizer.voiceId` is the empty string and the field
 * requires at least one character.
 */
export async function createWorkspaceAgent(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly userId: string;
    readonly name: string;
    readonly description: string | null;
  },
): Promise<FormActionResult<{ readonly status: "created"; readonly agentId: string }>> {
  try {
    const rows = await db
      .insert(schema.agent)
      .values({
        workspaceId: params.workspaceId,
        name: params.name,
        description: params.description,
        createdBy: params.userId,
      })
      .returning({ id: schema.agent.id });

    const created = rows[0];
    if (created === undefined) {
      return { status: "error", message: "Could not create the agent. Try again." };
    }
    return { status: "created", agentId: created.id };
  } catch (cause) {
    if (isUniqueViolation(cause, AGENT_NAME_INDEX)) {
      return {
        status: "invalid",
        message: "That name is taken.",
        fieldErrors: { name: "An agent in this workspace already has this name." },
      };
    }
    throw new Error(`Failed to create agent in workspace ${params.workspaceId}`, { cause });
  }
}

/**
 * Copies an agent and its live configuration into a new agent.
 *
 * The copy starts at version 1 with the source's current config, rather than
 * inheriting its history: version numbers are per agent and a copied history would
 * claim edits that never happened to this agent. A source that is still a draft
 * produces a draft, which is why the version insert is conditional.
 *
 * The source is read scoped by workspace, which is the ownership check: another
 * tenant's agent gets the same answer as a missing one, because confirming that an id
 * exists but belongs to someone else is itself a leak.
 */
export async function duplicateWorkspaceAgent(
  db: DatabaseExecutor,
  params: AgentScope & { readonly userId: string; readonly now: number },
): Promise<ActionResult<{ readonly status: "created"; readonly agentId: string }>> {
  const { workspaceId, agentId, userId } = params;

  const sourceRows = await db
    .select({
      name: schema.agent.name,
      description: schema.agent.description,
      currentVersion: schema.agent.currentVersion,
    })
    .from(schema.agent)
    .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspaceId)))
    .limit(1);

  const source = sourceRows[0];
  if (source === undefined) {
    return { status: "error", message: "That agent no longer exists." };
  }

  const liveVersion = source.currentVersion;

  const snapshotRows =
    liveVersion === null
      ? []
      : await db
          .select({
            config: schema.agentVersion.config,
            systemPrompt: schema.agentVersion.systemPrompt,
            localizedPrompts: schema.agentVersion.localizedPrompts,
          })
          .from(schema.agentVersion)
          .where(
            and(
              eq(schema.agentVersion.agentId, agentId),
              eq(schema.agentVersion.workspaceId, workspaceId),
              eq(schema.agentVersion.version, liveVersion),
            ),
          )
          .limit(1);

  const snapshot = snapshotRows[0];

  const taken = await db
    .select({ name: schema.agent.name })
    .from(schema.agent)
    .where(
      and(
        eq(schema.agent.workspaceId, workspaceId),
        like(schema.agent.name, `${copyNameStem(source.name)}%`),
      ),
    );
  const name = pickCopyName(source.name, new Set(taken.map((row) => row.name)), params.now);

  try {
    const copyId = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(schema.agent)
        .values({
          workspaceId,
          name,
          description: source.description,
          // A copy with a version is immediately callable; a copy of a draft is not.
          currentVersion: snapshot === undefined ? null : 1,
          createdBy: userId,
        })
        .returning({ id: schema.agent.id });

      const created = inserted[0];
      if (created === undefined) {
        throw new Error("insert returned no row");
      }

      if (snapshot !== undefined) {
        await tx.insert(schema.agentVersion).values({
          agentId: created.id,
          workspaceId,
          version: 1,
          config: snapshot.config,
          systemPrompt: snapshot.systemPrompt,
          localizedPrompts: snapshot.localizedPrompts,
          changeNote: `Copied from ${source.name}`,
          createdBy: userId,
        });
      }

      return created.id;
    });

    return { status: "created", agentId: copyId };
  } catch (cause) {
    if (isUniqueViolation(cause, AGENT_NAME_INDEX)) {
      return { status: "error", message: "A copy with that name already exists. Try again." };
    }
    throw new Error(`Failed to duplicate agent ${agentId}`, { cause });
  }
}

// ------------------------------------------------------------------ versions

export type AgentSnapshot = {
  readonly config: AgentConfig;
  readonly systemPrompt: string;
  readonly localizedPrompts: Record<string, string> | null;
};

export type AppendVersionResult =
  | { readonly status: "saved"; readonly version: number }
  | { readonly status: "missing" }
  | { readonly status: "archived" };

type AgentRepoint = {
  currentVersion: number;
  name?: string;
  description?: string | null;
};

/**
 * Appends an immutable version and repoints `currentVersion` at it, in one transaction
 * that first locks the agent row `for update`, so two concurrent saves get consecutive
 * numbers. Refuses an archived agent: archiving is final, and a save racing it must not
 * give the agent a live version again.
 */
export async function appendAgentVersion(
  db: DatabaseExecutor,
  params: AgentScope & {
    readonly userId: string;
    readonly snapshot: AgentSnapshot;
    readonly changeNote: string | null;
    /** Name and description to write with the repoint, when the save edits them. */
    readonly identity?: { readonly name: string; readonly description: string | null };
  },
): Promise<AppendVersionResult> {
  const { workspaceId, agentId } = params;
  const scoped = and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspaceId));

  // No catch: a unique violation on the agent name must reach the caller, which maps it.
  return db.transaction(async (tx) => {
    /*
      Serialise concurrent saves of this one agent.

      `for update` on the agent row rather than on the version table, because the
      thing being protected is "the next number for this agent" and the agent row is
      the only object every save of it touches. The lock also orders a save against an
      archive, so a save that waited on one sees `archivedAt` and stops.
    */
    const locked = await tx
      .select({ archivedAt: schema.agent.archivedAt })
      .from(schema.agent)
      .where(scoped)
      .limit(1)
      .for("update");

    const agent = locked[0];
    if (agent === undefined) return { status: "missing" };
    if (agent.archivedAt !== null) return { status: "archived" };

    const latest = await tx
      .select({ version: schema.agentVersion.version })
      .from(schema.agentVersion)
      .where(eq(schema.agentVersion.agentId, agentId))
      .orderBy(desc(schema.agentVersion.version))
      .limit(1);

    const version = (latest[0]?.version ?? 0) + 1;

    await tx.insert(schema.agentVersion).values({
      agentId,
      workspaceId,
      version,
      config: params.snapshot.config,
      systemPrompt: params.snapshot.systemPrompt,
      localizedPrompts: params.snapshot.localizedPrompts,
      changeNote: params.changeNote,
      createdBy: params.userId,
    });

    // Repointed only now, so a call starting mid-save pins the previous version
    // rather than a half-written one.
    const repoint: AgentRepoint = { currentVersion: version };
    if (params.identity !== undefined) {
      repoint.name = params.identity.name;
      repoint.description = params.identity.description;
    }
    await tx.update(schema.agent).set(repoint).where(scoped);

    return { status: "saved", version };
  });
}

export type RevertResult =
  | AppendVersionResult
  | { readonly status: "version_missing" }
  | { readonly status: "not_runnable"; readonly message: string };

/**
 * Appends a copy of an earlier version as the newest one. Never moves the pointer backwards.
 *
 * A version's number is also its position in history, and moving the pointer back
 * would make "what was live on Tuesday" unanswerable. A forward copy is both the truth
 * and reversible in turn.
 */
export async function revertAgentVersion(
  db: DatabaseExecutor,
  params: AgentScope & { readonly userId: string; readonly version: number },
): Promise<RevertResult> {
  const { workspaceId, agentId, version } = params;

  const sourceRows = await db
    .select({
      config: schema.agentVersion.config,
      systemPrompt: schema.agentVersion.systemPrompt,
      localizedPrompts: schema.agentVersion.localizedPrompts,
    })
    .from(schema.agentVersion)
    .where(
      and(
        eq(schema.agentVersion.agentId, agentId),
        eq(schema.agentVersion.workspaceId, workspaceId),
        eq(schema.agentVersion.version, version),
      ),
    )
    .limit(1);

  const source = sourceRows[0];
  if (source === undefined) return { status: "version_missing" };

  // An old version may predate a rule that a call now needs, such as a chosen voice.
  const runnable = runnableAgentConfigSchema.safeParse(source.config);
  if (!runnable.success) {
    return {
      status: "not_runnable",
      message: runnable.error.issues[0]?.message ?? `Version ${version} cannot be restored.`,
    };
  }

  return appendAgentVersion(db, {
    workspaceId,
    agentId,
    userId: params.userId,
    snapshot: {
      config: source.config,
      systemPrompt: source.systemPrompt,
      localizedPrompts: source.localizedPrompts,
    },
    changeNote: `Reverted to version ${version}`,
  });
}

// ------------------------------------------------------------------- archive

export type ArchiveResult = { readonly status: "archived" } | { readonly status: "missing" };

/** Archives the agent and unbinds every number pointing at it, in one transaction. Idempotent. */
export async function archiveWorkspaceAgent(
  db: DatabaseExecutor,
  scope: AgentScope,
): Promise<ArchiveResult> {
  const { workspaceId, agentId } = scope;

  return db.transaction(async (tx) => {
    // Clearing `currentVersion` keeps the data shape archived rows have always had.
    // `agentCallability` checks `archivedAt` first and no longer depends on it.
    const archived = await tx
      .update(schema.agent)
      .set({ archivedAt: new Date(), currentVersion: null })
      .where(
        and(
          eq(schema.agent.id, agentId),
          eq(schema.agent.workspaceId, workspaceId),
          isNull(schema.agent.archivedAt),
        ),
      )
      .returning({ id: schema.agent.id });

    /*
      Unbind the number.

      Without this the agent is archived and still the inbound target, so calls to
      that number reach an agent the engine refuses and die at setup: a number that
      rings and fails rather than one that is free to reassign. Scoped to the
      workspace as well as the agent, like every other write here. Run on a repeat
      archive too, so a number bound to an already-archived agent is released.
    */
    await tx
      .update(schema.phoneNumber)
      .set({ inboundAgentId: null })
      .where(
        and(
          eq(schema.phoneNumber.inboundAgentId, agentId),
          eq(schema.phoneNumber.workspaceId, workspaceId),
        ),
      );

    if (archived.length > 0) return { status: "archived" };

    // Nothing was updated: either it was already archived, which is success, or it is
    // not this workspace's agent.
    const existing = await loadAgentLifecycleState(tx, scope);
    return existing === undefined ? { status: "missing" } : { status: "archived" };
  });
}

// ------------------------------------------------------------- number binding

export type BindResult =
  | { readonly status: "bound" }
  | { readonly status: "agent_unavailable" }
  | { readonly status: "number_unavailable" };

/** Numbers page: point one active number at an agent, or unbind it (agentId null). Leaves the agent's other numbers alone. */
export async function pointNumberAtAgent(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly numberId: string;
    readonly agentId: string | null;
  },
): Promise<BindResult> {
  const { workspaceId, numberId, agentId } = params;

  if (
    agentId !== null &&
    !isBindableAgent(await loadAgentLifecycleState(db, { workspaceId, agentId }))
  ) {
    return { status: "agent_unavailable" };
  }

  const updated = await db
    .update(schema.phoneNumber)
    .set({ inboundAgentId: agentId })
    .where(
      and(
        eq(schema.phoneNumber.id, numberId),
        eq(schema.phoneNumber.workspaceId, workspaceId),
        isNull(schema.phoneNumber.releasedAt),
      ),
    )
    .returning({ id: schema.phoneNumber.id });

  return updated.length === 0 ? { status: "number_unavailable" } : { status: "bound" };
}

/** Agent builder: make `numberId` the only number ringing this agent, or unbind all of them (numberId null). */
export async function setAgentNumber(
  db: DatabaseExecutor,
  params: AgentScope & { readonly numberId: string | null },
): Promise<BindResult> {
  const { workspaceId, agentId, numberId } = params;

  return db.transaction(async (tx) => {
    // Locked so an archive cannot slip in between this check and the bind.
    const locked = await tx
      .select({ archivedAt: schema.agent.archivedAt })
      .from(schema.agent)
      .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspaceId)))
      .limit(1)
      .for("update");

    if (!isBindableAgent(locked[0])) return { status: "agent_unavailable" };

    const activeNumber = and(
      eq(schema.phoneNumber.workspaceId, workspaceId),
      isNull(schema.phoneNumber.releasedAt),
    );

    // Checked before anything is released, so a refused rebind keeps the old binding.
    if (numberId !== null) {
      const target = await tx
        .select({ id: schema.phoneNumber.id })
        .from(schema.phoneNumber)
        .where(and(eq(schema.phoneNumber.id, numberId), activeNumber))
        .limit(1);
      if (target[0] === undefined) return { status: "number_unavailable" };
    }

    // Release whatever this agent held, so a rebind does not leave two numbers
    // pointing at it.
    await tx
      .update(schema.phoneNumber)
      .set({ inboundAgentId: null })
      .where(
        and(
          eq(schema.phoneNumber.inboundAgentId, agentId),
          eq(schema.phoneNumber.workspaceId, workspaceId),
        ),
      );

    if (numberId !== null) {
      await tx
        .update(schema.phoneNumber)
        .set({ inboundAgentId: agentId })
        .where(and(eq(schema.phoneNumber.id, numberId), activeNumber));
    }

    return { status: "bound" };
  });
}
