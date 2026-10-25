"use server";

import { z } from "zod";
import {
  mcpServerAuthSchema,
  mcpServerUrlSchema,
  type McpServerAuth,
  type McpTool,
  type Result,
} from "@voxai/core";
import {
  createMcpServer,
  deleteMcpServer,
  getMcpServersForCall,
  recordMcpRefresh,
} from "@voxai/db";
import { guardedMcpTransport, openMcpSession } from "@voxai/providers";
import { runAction } from "../../../lib/action";
import {
  fieldErrorsFrom,
  type ActionResult,
  type FormActionResult,
} from "../../../lib/action-result";
import { serverEnv } from "../../../lib/env";

/**
 * MCP server mutations: adding one, refreshing its tool list, and removing it.
 *
 * A server is connected to before it is stored, so the Tools page only ever lists a
 * server that has answered at least once, with the tools it actually has. The secret
 * header is handed to `@voxai/db`, which encrypts it before it is written and never
 * returns it.
 */

const adminOnly = {
  role: "admin",
  denied: { status: "error", message: "Only an owner or admin can manage MCP servers." },
} as const;

/** How long the dashboard waits on a server while someone watches a spinner. */
const CONNECT_TIMEOUT_MS = 8_000;

const addServerSchema = z.object({
  name: z.string().trim().min(1, "Give the server a name.").max(60, "Use 60 characters or fewer."),
  url: mcpServerUrlSchema,
  authHeaderName: z.string().trim().max(100),
  authValue: z.string().max(4000),
});

export type AddMcpServerInput = z.input<typeof addServerSchema>;

/** Connects to a server and lists its tools, for adding or refreshing it. */
async function listServerTools(params: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}): Promise<Result<readonly McpTool[]>> {
  const transport = guardedMcpTransport({
    allowsPrivateNetworks: serverEnv().OUTBOUND_ALLOW_PRIVATE_NETWORKS,
  });
  const session = await openMcpSession({
    url: params.url,
    headers: params.headers,
    transport,
    timeoutMs: CONNECT_TIMEOUT_MS,
    signal: undefined,
  });
  if (!session.ok) return session;
  const tools = await session.value.listTools({ timeoutMs: CONNECT_TIMEOUT_MS, signal: undefined });
  await session.value.close();
  return tools;
}

export async function addMcpServer(
  input: AddMcpServerInput,
): Promise<FormActionResult<{ readonly status: "added"; readonly toolCount: number }>> {
  return runAction(adminOnly, async (context) => {
    const parsed = addServerSchema.safeParse(input);
    if (!parsed.success) {
      return {
        status: "invalid",
        message: "Check the highlighted fields.",
        fieldErrors: fieldErrorsFrom(parsed.error.issues),
      };
    }

    // The secret decides whether there is a header at all. The form fills in a header name
    // by default, so an empty secret means the server is open, not a half-filled form.
    let auth: McpServerAuth | null = null;
    if (parsed.data.authValue !== "") {
      const parsedAuth = mcpServerAuthSchema.safeParse({
        headerName: parsed.data.authHeaderName,
        value: parsed.data.authValue,
      });
      if (!parsedAuth.success) {
        return {
          status: "invalid",
          message: "Check the auth header.",
          fieldErrors: { authHeaderName: "Letters, digits and dashes, such as Authorization." },
        };
      }
      auth = parsedAuth.data;
    }

    const tools = await listServerTools({
      url: parsed.data.url,
      headers: auth === null ? {} : { [auth.headerName]: auth.value },
    });
    if (!tools.ok) {
      return { status: "error", message: `Could not connect: ${tools.error.message}` };
    }

    const created = await createMcpServer({
      workspaceId: context.workspace.id,
      name: parsed.data.name,
      url: parsed.data.url,
      auth,
      tools: tools.value,
    });
    if (!created.ok) {
      return {
        status: "invalid",
        message: created.error.message,
        fieldErrors: { name: created.error.message },
      };
    }

    context.revalidate("/tools");
    return { status: "added", toolCount: tools.value.length };
  });
}

export async function refreshMcpServer(
  serverId: string,
): Promise<ActionResult<{ readonly status: "refreshed"; readonly toolCount: number }>> {
  return runAction(adminOnly, async (context) => {
    const id = z.string().uuid().safeParse(serverId);
    const [server] = id.success
      ? await getMcpServersForCall({ workspaceId: context.workspace.id, ids: [id.data] })
      : [];
    if (server === undefined) {
      return { status: "error", message: "That MCP server is not in this workspace." };
    }

    const tools = await listServerTools({ url: server.url, headers: server.headers });
    await recordMcpRefresh({
      workspaceId: context.workspace.id,
      id: server.id,
      outcome: tools.ok
        ? { ok: true, tools: tools.value }
        : { ok: false, message: tools.error.message },
    });
    context.revalidate("/tools");
    if (!tools.ok) return { status: "error", message: `Could not connect: ${tools.error.message}` };
    return { status: "refreshed", toolCount: tools.value.length };
  });
}

export async function removeMcpServer(
  serverId: string,
): Promise<ActionResult<{ readonly status: "removed" }>> {
  return runAction(adminOnly, async (context) => {
    const id = z.string().uuid().safeParse(serverId);
    const removed = id.success
      ? await deleteMcpServer({ workspaceId: context.workspace.id, id: id.data })
      : false;
    if (!removed) return { status: "error", message: "That MCP server is not in this workspace." };
    context.revalidate("/tools");
    return { status: "removed" };
  });
}
