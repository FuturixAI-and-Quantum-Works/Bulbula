"use server";

import { z } from "zod";
import { jsonValueSchema, type JsonValue } from "@voxai/core";
import { deleteTool, listHttpTools, saveHttpTool } from "@voxai/db";
import { runAction } from "../../../lib/action";
import type { ActionResult, FormActionResult } from "../../../lib/action-result";
import { parseCustomToolDraft, type CustomToolDraft } from "../../../lib/custom-tool-form";
import { runEngineToolTest, type ToolTestOutcome } from "../../../lib/engine-tool-test";
import { serverEnv } from "../../../lib/env";

/**
 * Custom tool mutations: saving one, deleting it, and testing it.
 *
 * Saving stores the definition and, when one is typed, the secret header, which
 * `@voxai/db` encrypts before writing and never returns. An edit with the secret left
 * empty keeps the stored one. Testing asks the engine to run the saved tool.
 */

const adminOnly = {
  role: "admin",
  denied: { status: "error", message: "Only an owner or admin can manage tools." },
} as const;

const idSchema = z.string().uuid();

export async function saveCustomTool(
  toolId: string | null,
  draft: CustomToolDraft,
): Promise<FormActionResult<{ readonly status: "saved"; readonly toolId: string }>> {
  return runAction(adminOnly, async (context) => {
    const id = toolId === null ? null : idSchema.safeParse(toolId);
    if (id !== null && !id.success) {
      return { status: "error", message: "That tool is not in this workspace." };
    }

    const existing =
      id === null
        ? undefined
        : (await listHttpTools({ workspaceId: context.workspace.id })).find(
            (tool) => tool.id === id.data,
          );
    if (id !== null && existing === undefined) {
      return { status: "error", message: "That tool is not in this workspace." };
    }

    const parsed = parseCustomToolDraft(
      draft,
      existing?.secretHeaderName !== null && existing !== undefined,
    );
    if (!parsed.ok) {
      const count = Object.keys(parsed.fieldErrors).length;
      return {
        status: "invalid",
        message: count === 1 ? "One field needs attention." : `${count} fields need attention.`,
        fieldErrors: parsed.fieldErrors,
      };
    }

    const saved = await saveHttpTool(
      id === null
        ? {
            workspaceId: context.workspace.id,
            input: parsed.value.input,
            secret: parsed.value.secret,
          }
        : {
            workspaceId: context.workspace.id,
            id: id.data,
            input: parsed.value.input,
            secret: parsed.value.secret,
          },
    );
    if (!saved.ok) {
      return saved.error.code === "invalid_input"
        ? {
            status: "invalid",
            message: saved.error.message,
            fieldErrors: { name: saved.error.message },
          }
        : { status: "error", message: saved.error.message };
    }

    context.revalidate("/tools");
    context.revalidate(`/tools/custom/${saved.value.id}`);
    return { status: "saved", toolId: saved.value.id };
  });
}

export async function deleteCustomTool(
  toolId: string,
): Promise<ActionResult<{ readonly status: "deleted" }>> {
  return runAction(adminOnly, async (context) => {
    const id = idSchema.safeParse(toolId);
    const deleted = id.success
      ? await deleteTool({ workspaceId: context.workspace.id, id: id.data })
      : false;
    if (!deleted) return { status: "error", message: "That tool is not in this workspace." };
    context.revalidate("/tools");
    return { status: "deleted" };
  });
}

const testArgumentsSchema = z.record(z.string(), jsonValueSchema);

export async function testCustomTool(
  toolId: string,
  /** Typed for the caller, and parsed anyway: a server action's input is a request body. */
  toolArguments: Readonly<Record<string, JsonValue>>,
): Promise<ToolTestOutcome> {
  return runAction(
    { role: "member", returnTo: "/tools" },
    async (context): Promise<ToolTestOutcome> => {
      const id = idSchema.safeParse(toolId);
      const args = testArgumentsSchema.safeParse(toolArguments);
      if (!id.success || !args.success) {
        return { status: "error", message: "The test's values could not be read." };
      }
      const env = serverEnv();
      return runEngineToolTest({
        baseUrl: env.ENGINE_INTERNAL_URL,
        token: env.ENGINE_INTERNAL_TOKEN,
        workspaceId: context.workspace.id,
        toolId: id.data,
        toolArguments: args.data,
      });
    },
  );
}
