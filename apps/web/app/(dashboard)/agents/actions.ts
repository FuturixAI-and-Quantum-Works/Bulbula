"use server";

import { z } from "zod";
import { runnableAgentConfigSchema, type AgentConfig } from "@voxai/core";
import { isUniqueViolation } from "@voxai/db";
import { runAction } from "../../../lib/action";
import {
  fieldErrorsFrom,
  type ActionResult,
  type FormActionResult,
} from "../../../lib/action-result";
import {
  AGENT_NAME_INDEX,
  appendAgentVersion,
  archiveWorkspaceAgent,
  createWorkspaceAgent,
  duplicateWorkspaceAgent,
  revertAgentVersion,
  setAgentNumber,
} from "../../../lib/agent-lifecycle";

/**
 * Everything that writes an agent.
 *
 * Server actions rather than route handlers because the builder is a client
 * component that needs the result inline — including per-field validation errors,
 * which a redirect cannot carry. They run on the server either way, and that is
 * the part that matters: every one runs in `runAction`, which re-resolves the workspace
 * from the session, and every lifecycle function scopes the id it was handed by that
 * workspace, because a server action is a public endpoint no matter which component
 * calls it. An `agentId` arriving here is user input, exactly like one in a URL.
 *
 * ## Versions are appended, never updated
 *
 * A call can run for twenty minutes and pins the version it started with, so
 * editing an agent must not change a conversation already in progress. Saving
 * therefore inserts a new `agent_version` row and repoints `agent.currentVersion`
 * at it. Nothing here ever updates a config in place.
 */

// -------------------------------------------------------------------- results

export type { FieldErrors } from "../../../lib/action-result";

export type SaveAgentResult = FormActionResult<{ status: "saved"; version: number }>;

export type CreateAgentResult = FormActionResult<{ status: "created"; agentId: string }>;

export type AgentMutationResult = ActionResult<{ status: "ok" }>;

// -------------------------------------------------------------------- schemas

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

/** Creates an agent with no version. See `createWorkspaceAgent`. */
export async function createAgent(name: string, description: string): Promise<CreateAgentResult> {
  return runAction(
    { role: "member", returnTo: "/agents" },
    async (context): Promise<CreateAgentResult> => {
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

      const result = await createWorkspaceAgent(context.db, {
        workspaceId: context.workspace.id,
        userId: context.user.id,
        name: parsed.data.name,
        description: parsed.data.description,
      });
      if (result.status === "created") context.revalidate("/agents");
      return result;
    },
  );
}

// ------------------------------------------------------------------ duplicate

/** Copies an agent and its live configuration into a new agent. See `duplicateWorkspaceAgent`. */
export async function duplicateAgent(agentId: string): Promise<CreateAgentResult> {
  return runAction(
    { role: "member", returnTo: "/agents" },
    async (context): Promise<CreateAgentResult> => {
      const result = await duplicateWorkspaceAgent(context.db, {
        workspaceId: context.workspace.id,
        agentId,
        userId: context.user.id,
        now: Date.now(),
      });
      if (result.status === "created") context.revalidate("/agents");
      return result;
    },
  );
}

// ------------------------------------------------------------------- archive

/**
 * Retires an agent.
 *
 * A soft delete, and not a compromise: `call.agentId` is `onDelete: "restrict"`
 * because a call is the audit trail, so a hard delete
 * would either fail on any agent that has ever run or take the evidence with it.
 * Setting `archivedAt` removes the agent from every list and stops it answering,
 * while the history stays explainable. The dialog says so rather than implying the
 * rows are gone.
 */
export async function archiveAgent(agentId: string): Promise<AgentMutationResult> {
  return runAction(
    { role: "member", returnTo: "/agents" },
    async (context): Promise<AgentMutationResult> => {
      const result = await archiveWorkspaceAgent(context.db, {
        workspaceId: context.workspace.id,
        agentId,
      });
      if (result.status === "missing") {
        return { status: "error", message: "That agent no longer exists." };
      }

      context.revalidate("/agents");
      return { status: "ok" };
    },
  );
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
  return runAction(
    { role: "member", returnTo: `/agents/${agentId}` },
    async (context): Promise<SaveAgentResult> => {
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

      try {
        const result = await appendAgentVersion(context.db, {
          workspaceId: context.workspace.id,
          agentId,
          userId: context.user.id,
          snapshot: { config, systemPrompt: payload.systemPrompt, localizedPrompts: null },
          changeNote: payload.changeNote,
          identity: { name: payload.name, description: payload.description },
        });

        switch (result.status) {
          case "missing":
            return { status: "error", message: "That agent no longer exists." };
          case "archived":
            return {
              status: "error",
              message: "This agent has been archived, so it cannot be saved.",
            };
          case "saved":
            context.revalidate("/agents");
            context.revalidate(`/agents/${agentId}`);
            return { status: "saved", version: result.version };
        }
      } catch (cause) {
        if (isUniqueViolation(cause, AGENT_NAME_INDEX)) {
          return {
            status: "invalid",
            message: "That name is taken.",
            fieldErrors: { name: "Another agent in this workspace already has this name." },
          };
        }
        throw new Error(`Failed to save agent ${agentId}`, { cause });
      }
    },
  );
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
  return runAction(
    { role: "member", returnTo: `/agents/${agentId}` },
    async (context): Promise<SaveAgentResult> => {
      const result = await revertAgentVersion(context.db, {
        workspaceId: context.workspace.id,
        agentId,
        userId: context.user.id,
        version,
      });

      switch (result.status) {
        case "missing":
          return { status: "error", message: "That agent no longer exists." };
        case "archived":
          return {
            status: "error",
            message: "This agent has been archived, so it cannot be restored.",
          };
        case "version_missing":
          return { status: "error", message: `Version ${version} does not exist.` };
        case "not_runnable":
          return { status: "error", message: result.message };
        case "saved":
          context.revalidate(`/agents/${agentId}`);
          context.revalidate("/agents");
          return { status: "saved", version: result.version };
      }
    },
  );
}

/**
 * Rebinds which number rings this agent.
 *
 * `phone_number.inboundAgentId` is the only record of the binding: the engine routes
 * an inbound call by it, and the builder derives the selected number from it. This
 * releases every number currently pointing at the agent before binding the new one,
 * so a rebind from this page never leaves two numbers ringing the same agent.
 */
export async function setInboundNumber(
  agentId: string,
  phoneNumberId: string | null,
): Promise<AgentMutationResult> {
  return runAction(
    { role: "member", returnTo: `/agents/${agentId}` },
    async (context): Promise<AgentMutationResult> => {
      const result = await setAgentNumber(context.db, {
        workspaceId: context.workspace.id,
        agentId,
        numberId: phoneNumberId,
      });

      switch (result.status) {
        case "agent_unavailable":
          return { status: "error", message: "That agent no longer exists." };
        case "number_unavailable":
          return { status: "error", message: "That number is not in this workspace." };
        case "bound":
          context.revalidate(`/agents/${agentId}`);
          context.revalidate("/agents");
          return { status: "ok" };
      }
    },
  );
}
