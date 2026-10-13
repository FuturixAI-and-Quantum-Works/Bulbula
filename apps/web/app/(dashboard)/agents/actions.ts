"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, like } from "drizzle-orm";
import { z } from "zod";
import { runnableAgentConfigSchema, type AgentConfig } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { assertWorkspaceOwns, requireWorkspace } from "../../../lib/session";

/**
 * Everything that writes an agent.
 *
 * Server actions rather than route handlers because the builder is a client
 * component that needs the result inline — including per-field validation errors,
 * which a redirect cannot carry. They run on the server either way, and that is
 * the part that matters: every one re-resolves the workspace from the session and
 * re-checks ownership of the id it was handed, because a server action is a public
 * endpoint no matter which component calls it. An `agentId` arriving here is user
 * input, exactly like one in a URL.
 *
 * ## Versions are appended, never updated
 *
 * A call can run for twenty minutes and pins the version it started with, so
 * editing an agent must not change a conversation already in progress. Saving
 * therefore inserts a new `agent_version` row and repoints `agent.currentVersion`
 * at it. Nothing here ever updates a config in place.
 */

// -------------------------------------------------------------------- results

/**
 * Field errors keyed by dotted path, matching the payload shape:
 * `name`, `systemPrompt`, `config.synthesizer.voiceId`.
 *
 * A flat map rather than a nested tree because the builder looks each field up by
 * the path it already knows, and a tree would mean walking it at every `Field`.
 */
export type FieldErrors = Record<string, string>;

export type SaveAgentResult =
  | { status: "saved"; version: number }
  /**
   * Validation failed. `fieldErrors` is what reaches the individual `Field`s;
   * `message` is the summary, because a user whose error is on a tab they cannot
   * see needs to be told something happened.
   */
  | { status: "invalid"; message: string; fieldErrors: FieldErrors }
  | { status: "error"; message: string };

export type CreateAgentResult =
  | { status: "created"; agentId: string }
  | { status: "invalid"; message: string; fieldErrors: FieldErrors }
  | { status: "error"; message: string };

export type AgentMutationResult = { status: "ok" } | { status: "error"; message: string };

// -------------------------------------------------------------------- helpers

/**
 * Postgres's unique-violation code, which is how a duplicate agent name arrives.
 *
 * Checked rather than pre-queried because the check-then-insert version has a race
 * that the unique index closes anyway: two tabs saving the same new name would
 * both pass a prior lookup. Narrowed with `in` rather than an assertion, so no
 * `as` is needed to read the driver's own code off the error.
 */
const UNIQUE_VIOLATION = "23505";

/**
 * The one field of a `pg` driver error this module reads.
 *
 * Parsed rather than asserted, because a thrown value is exactly the kind of
 * external payload AGENTS.md §4 means: the driver's own type is not in scope here,
 * and `"code" in error` narrows to `unknown` anyway. The catch sites narrow to
 * `Error` first, so this only ever runs on a real thrown error.
 */
const driverErrorSchema = z.object({ code: z.string() });

function isDuplicateName(cause: Error): boolean {
  const parsed = driverErrorSchema.safeParse(cause);
  return parsed.success && parsed.data.code === UNIQUE_VIOLATION;
}

/**
 * Zod issues flattened onto the dotted paths the form uses.
 *
 * Only the first issue per path is kept. A field showing two contradictory
 * messages at once is worse than showing the more specific one, and Zod reports
 * its issues in schema order, so the first is the closest to the root cause.
 */
function fieldErrorsFrom(issues: readonly z.core.$ZodIssue[]) {
  const errors = new Map<string, string>();
  for (const issue of issues) {
    const path = issue.path.join(".");
    // `Map` rather than an object literal: first-write-wins is one `has` check,
    // and the return type is inferred rather than annotated as an open dictionary.
    if (!errors.has(path)) {
      errors.set(path, issue.message);
    }
  }
  return Object.fromEntries(errors) satisfies FieldErrors;
}

/**
 * The agent's name, and the description shown in lists.
 *
 * `max(100)` matches the unique index's practical use rather than a column limit —
 * `text` has none — and keeps a pasted paragraph from becoming a row nobody can
 * read. The description is nullable rather than optional because the column is,
 * and an empty string in the database would render as a blank line in the list.
 */
const agentIdentitySchema = z.object({
  name: z.string().trim().min(1, "Give the agent a name.").max(100, "Use 100 characters or fewer."),
  description: z.string().trim().max(500, "Use 500 characters or fewer.").nullable(),
});

/**
 * The whole save payload.
 *
 * `config` is `agentConfigSchema` plus the check that every provider can run a call,
 * so the dashboard and the voice engine validate against one schema and cannot
 * drift, and a new version never names a provider whose calls would all fail. The
 * prompt is separate because it is a separate column: large, edited constantly, and
 * worth reading without pulling the config blob.
 */
const saveAgentSchema = agentIdentitySchema.extend({
  systemPrompt: z.string().max(24_000, "The prompt is too long to store."),
  changeNote: z.string().trim().max(200, "Use 200 characters or fewer.").nullable(),
  config: runnableAgentConfigSchema,
});

/** What the builder sends. Inferred from the schema, so the two cannot disagree. */
export type SaveAgentInput = z.input<typeof saveAgentSchema>;

// --------------------------------------------------------------------- create

/**
 * Creates an agent with no version.
 *
 * Deliberately not "create with the default config". `agent.currentVersion` is
 * nullable precisely so an agent can exist as a draft before its first save, and a
 * draft cannot take a call — which is the honest state for an agent whose voice
 * has not been chosen yet. Writing a version here would mean either inventing a
 * voice id or writing a config that `agentConfigSchema` rejects, since
 * `defaultAgentConfig.synthesizer.voiceId` is the empty string and the field
 * requires at least one character.
 */
export async function createAgent(name: string, description: string): Promise<CreateAgentResult> {
  const { user, workspace } = await requireWorkspace("/agents");

  const trimmedDescription = description.trim();
  const parsed = agentIdentitySchema.safeParse({
    name,
    description: trimmedDescription === "" ? null : trimmedDescription,
  });

  if (!parsed.success) {
    return {
      status: "invalid",
      message: "Check the highlighted fields.",
      fieldErrors: fieldErrorsFrom(parsed.error.issues),
    };
  }

  const db = getDb();

  try {
    const rows = await db
      .insert(schema.agent)
      .values({
        workspaceId: workspace.id,
        name: parsed.data.name,
        description: parsed.data.description,
        createdBy: user.id,
      })
      .returning({ id: schema.agent.id });

    const created = rows[0];
    if (created === undefined) {
      return { status: "error", message: "Could not create the agent. Try again." };
    }

    revalidatePath("/agents");
    return { status: "created", agentId: created.id };
  } catch (cause) {
    if (cause instanceof Error && isDuplicateName(cause)) {
      return {
        status: "invalid",
        message: "That name is taken.",
        fieldErrors: { name: "An agent in this workspace already has this name." },
      };
    }
    throw new Error(`Failed to create agent in workspace ${workspace.id}`, { cause });
  }
}

// ------------------------------------------------------------------ duplicate

/**
 * A name nobody in the workspace is using yet, based on `Name (copy)`.
 *
 * One query for every candidate rather than a lookup per attempt: a loop of
 * awaits against Postgres on a request the user is watching costs a round trip per
 * collision, and the answer is already in the first result set.
 */
async function availableCopyName(workspaceId: string, baseName: string): Promise<string> {
  const db = getDb();

  // Trimmed so the suffix still fits the 100-character cap on a long name.
  const stem = baseName.slice(0, 80);

  const taken = await db
    .select({ name: schema.agent.name })
    .from(schema.agent)
    .where(and(eq(schema.agent.workspaceId, workspaceId), like(schema.agent.name, `${stem}%`)));

  const takenNames = new Set(taken.map((row) => row.name));

  const first = `${stem} (copy)`;
  if (!takenNames.has(first)) {
    return first;
  }

  // Bounded rather than open-ended: past a couple of dozen copies of one agent the
  // user has a different problem, and an unbounded search is a way to hang a
  // request rather than a way to succeed.
  for (let attempt = 2; attempt <= 25; attempt += 1) {
    const candidate = `${stem} (copy ${attempt})`;
    if (!takenNames.has(candidate)) {
      return candidate;
    }
  }

  return `${stem} (copy ${Date.now()})`;
}

/**
 * Copies an agent and its live configuration into a new agent.
 *
 * The copy starts at version 1 with the source's current config, rather than
 * inheriting its history: version numbers are per agent and a copied history would
 * claim edits that never happened to this agent. A source that is still a draft
 * produces a draft, which is why the version insert is conditional.
 */
export async function duplicateAgent(agentId: string): Promise<CreateAgentResult> {
  const { user, workspace } = await requireWorkspace("/agents");

  if (!(await assertWorkspaceOwns(workspace.id, "agent", agentId))) {
    // The same answer a missing agent gets. Confirming that an id exists but
    // belongs to someone else is itself a leak.
    return { status: "error", message: "That agent no longer exists." };
  }

  const db = getDb();

  const sourceRows = await db
    .select({
      name: schema.agent.name,
      description: schema.agent.description,
      currentVersion: schema.agent.currentVersion,
    })
    .from(schema.agent)
    .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)))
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
              eq(schema.agentVersion.workspaceId, workspace.id),
              eq(schema.agentVersion.version, liveVersion),
            ),
          )
          .limit(1);

  const snapshot = snapshotRows[0];
  const name = await availableCopyName(workspace.id, source.name);

  try {
    const agentId2 = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(schema.agent)
        .values({
          workspaceId: workspace.id,
          name,
          description: source.description,
          // A copy with a version is immediately callable; a copy of a draft is not.
          currentVersion: snapshot === undefined ? null : 1,
          createdBy: user.id,
        })
        .returning({ id: schema.agent.id });

      const created = inserted[0];
      if (created === undefined) {
        throw new Error("insert returned no row");
      }

      if (snapshot !== undefined) {
        await tx.insert(schema.agentVersion).values({
          agentId: created.id,
          workspaceId: workspace.id,
          version: 1,
          config: snapshot.config,
          systemPrompt: snapshot.systemPrompt,
          localizedPrompts: snapshot.localizedPrompts,
          changeNote: `Copied from ${source.name}`,
          createdBy: user.id,
        });
      }

      return created.id;
    });

    revalidatePath("/agents");
    return { status: "created", agentId: agentId2 };
  } catch (cause) {
    if (cause instanceof Error && isDuplicateName(cause)) {
      return { status: "error", message: "A copy with that name already exists. Try again." };
    }
    throw new Error(`Failed to duplicate agent ${agentId}`, { cause });
  }
}

// ------------------------------------------------------------------- archive

/**
 * Retires an agent.
 *
 * A soft delete, and not a compromise: `call.agentId` is `onDelete: "restrict"`
 * because a call is both the billing record and the audit trail, so a hard delete
 * would either fail on any agent that has ever run or take the evidence with it.
 * Setting `archivedAt` removes the agent from every list and stops it answering,
 * while the history stays explainable. The dialog says so rather than implying the
 * rows are gone.
 */
export async function archiveAgent(agentId: string): Promise<AgentMutationResult> {
  const { workspace } = await requireWorkspace("/agents");

  if (!(await assertWorkspaceOwns(workspace.id, "agent", agentId))) {
    return { status: "error", message: "That agent no longer exists." };
  }

  const db = getDb();

  await db.transaction(async (tx) => {
    await tx
      .update(schema.agent)
      .set({ archivedAt: new Date(), currentVersion: null })
      .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)));

    /*
      Unbind the number.

      Without this the agent is archived and still the inbound target, so calls to
      that number reach an agent whose `currentVersion` is now null and die at
      setup — a number that rings and fails rather than one that is free to
      reassign. Scoped to the workspace as well as the agent, like every other
      write here.
    */
    await tx
      .update(schema.phoneNumber)
      .set({ inboundAgentId: null })
      .where(
        and(
          eq(schema.phoneNumber.inboundAgentId, agentId),
          eq(schema.phoneNumber.workspaceId, workspace.id),
        ),
      );
  });

  revalidatePath("/agents");
  return { status: "ok" };
}

// ---------------------------------------------------------------------- save

/**
 * Saves an agent, appending a new immutable version.
 *
 * The version number is computed inside a transaction that first locks the agent
 * row. Two browser tabs saving at once would otherwise both read the same
 * `max(version)` and race on the unique index; the lock makes the second wait and
 * read the first's number. That is cheap here because the lock is per agent and
 * held for one insert.
 */
export async function saveAgent(agentId: string, input: SaveAgentInput): Promise<SaveAgentResult> {
  const { user, workspace } = await requireWorkspace(`/agents/${agentId}`);

  if (!(await assertWorkspaceOwns(workspace.id, "agent", agentId))) {
    return { status: "error", message: "That agent no longer exists." };
  }

  // Parsed at the boundary, so everything below works with an already-correct
  // `AgentConfig` rather than whatever the client sent.
  const parsed = saveAgentSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = fieldErrorsFrom(parsed.error.issues);
    return {
      status: "invalid",
      message:
        Object.keys(fieldErrors).length === 1
          ? "One field needs attention before this can be saved."
          : `${Object.keys(fieldErrors).length} fields need attention before this can be saved.`,
      fieldErrors,
    };
  }

  const payload = parsed.data;
  const config: AgentConfig = payload.config;

  const db = getDb();

  try {
    const version = await db.transaction(async (tx) => {
      /*
        Serialise concurrent saves of this one agent.

        `for update` on the agent row rather than on the version table, because the
        thing being protected is "the next number for this agent" and the agent row
        is the only object every save of it touches. Workspace-scoped in the same
        statement, so a locked row is always one this workspace owns.
      */
      const locked = await tx
        .select({ id: schema.agent.id })
        .from(schema.agent)
        .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)))
        .limit(1)
        .for("update");

      if (locked[0] === undefined) {
        throw new Error("agent disappeared mid-save");
      }

      const latest = await tx
        .select({ version: schema.agentVersion.version })
        .from(schema.agentVersion)
        .where(eq(schema.agentVersion.agentId, agentId))
        .orderBy(desc(schema.agentVersion.version))
        .limit(1);

      const nextVersion = (latest[0]?.version ?? 0) + 1;

      await tx.insert(schema.agentVersion).values({
        agentId,
        workspaceId: workspace.id,
        version: nextVersion,
        config,
        systemPrompt: payload.systemPrompt,
        changeNote: payload.changeNote,
        createdBy: user.id,
      });

      await tx
        .update(schema.agent)
        .set({
          name: payload.name,
          description: payload.description,
          // Repointed only now, so a call starting mid-save pins the previous
          // version rather than a half-written one.
          currentVersion: nextVersion,
        })
        .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)));

      return nextVersion;
    });

    revalidatePath("/agents");
    revalidatePath(`/agents/${agentId}`);
    return { status: "saved", version };
  } catch (cause) {
    if (cause instanceof Error && isDuplicateName(cause)) {
      return {
        status: "invalid",
        message: "That name is taken.",
        fieldErrors: { name: "Another agent in this workspace already has this name." },
      };
    }
    throw new Error(`Failed to save agent ${agentId}`, { cause });
  }
}

/**
 * Reverts an agent to an earlier configuration.
 *
 * Implemented as a forward save rather than by repointing `currentVersion` at the
 * old row. A version's number is also its position in history, and moving the
 * pointer backwards would make "what was live on Tuesday" unanswerable. Reverting
 * therefore appends a copy of the old config as the newest version, which is both
 * the truth and reversible in turn.
 */
export async function revertAgentToVersion(
  agentId: string,
  version: number,
): Promise<SaveAgentResult> {
  const { user, workspace } = await requireWorkspace(`/agents/${agentId}`);

  if (!(await assertWorkspaceOwns(workspace.id, "agent", agentId))) {
    return { status: "error", message: "That agent no longer exists." };
  }

  const db = getDb();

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
        eq(schema.agentVersion.workspaceId, workspace.id),
        eq(schema.agentVersion.version, version),
      ),
    )
    .limit(1);

  const source = sourceRows[0];
  if (source === undefined) {
    return { status: "error", message: `Version ${version} does not exist.` };
  }

  const runnable = runnableAgentConfigSchema.safeParse(source.config);
  if (!runnable.success) {
    return {
      status: "error",
      message: runnable.error.issues[0]?.message ?? `Version ${version} cannot be restored.`,
    };
  }

  const nextVersion = await db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: schema.agent.id })
      .from(schema.agent)
      .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)))
      .limit(1)
      .for("update");

    if (locked[0] === undefined) {
      throw new Error("agent disappeared mid-revert");
    }

    const latest = await tx
      .select({ version: schema.agentVersion.version })
      .from(schema.agentVersion)
      .where(eq(schema.agentVersion.agentId, agentId))
      .orderBy(desc(schema.agentVersion.version))
      .limit(1);

    const created = (latest[0]?.version ?? 0) + 1;

    await tx.insert(schema.agentVersion).values({
      agentId,
      workspaceId: workspace.id,
      version: created,
      config: source.config,
      systemPrompt: source.systemPrompt,
      localizedPrompts: source.localizedPrompts,
      changeNote: `Reverted to version ${version}`,
      createdBy: user.id,
    });

    await tx
      .update(schema.agent)
      .set({ currentVersion: created })
      .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)));

    return created;
  });

  revalidatePath(`/agents/${agentId}`);
  revalidatePath("/agents");
  return { status: "saved", version: nextVersion };
}

/**
 * Rebinds which number rings this agent.
 *
 * Both sides of the relationship are written in one transaction:
 * `phone_number.inboundAgentId` is what the inbound webhook reads, and
 * `agent.inboundPhoneNumberId` is what the builder shows. Writing one without the
 * other leaves a number that rings an agent the UI says is unbound.
 */
export async function setInboundNumber(
  agentId: string,
  phoneNumberId: string | null,
): Promise<AgentMutationResult> {
  const { workspace } = await requireWorkspace(`/agents/${agentId}`);

  if (!(await assertWorkspaceOwns(workspace.id, "agent", agentId))) {
    return { status: "error", message: "That agent no longer exists." };
  }

  if (
    phoneNumberId !== null &&
    !(await assertWorkspaceOwns(workspace.id, "phoneNumber", phoneNumberId))
  ) {
    return { status: "error", message: "That number is not in this workspace." };
  }

  const db = getDb();

  await db.transaction(async (tx) => {
    // Release whatever this agent held, so a rebind does not leave two numbers
    // pointing at it.
    await tx
      .update(schema.phoneNumber)
      .set({ inboundAgentId: null })
      .where(
        and(
          eq(schema.phoneNumber.inboundAgentId, agentId),
          eq(schema.phoneNumber.workspaceId, workspace.id),
        ),
      );

    if (phoneNumberId !== null) {
      await tx
        .update(schema.phoneNumber)
        .set({ inboundAgentId: agentId })
        .where(
          and(
            eq(schema.phoneNumber.id, phoneNumberId),
            eq(schema.phoneNumber.workspaceId, workspace.id),
          ),
        );
    }

    await tx
      .update(schema.agent)
      .set({ inboundPhoneNumberId: phoneNumberId })
      .where(and(eq(schema.agent.id, agentId), eq(schema.agent.workspaceId, workspace.id)));
  });

  revalidatePath(`/agents/${agentId}`);
  revalidatePath("/agents");
  return { status: "ok" };
}
