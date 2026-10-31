"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { mcpServerAuthSchema, mcpServerUrlSchema, type McpServerAuth } from "@voxai/core";
import {
  createMcpServer,
  deleteMcpServer,
  getMcpServerForSignIn,
  getMcpServersForCall,
  listMcpServers,
  recordMcpRefresh,
} from "@voxai/db";
import { guardedOAuthHttp, oauthRefresher } from "@voxai/providers";
import { runAction } from "../../../lib/action";
import {
  fieldErrorsFrom,
  type ActionResult,
  type FormActionResult,
} from "../../../lib/action-result";
import { serverEnv } from "../../../lib/env";
import { listServerTools, startMcpSignIn, type ManualClient } from "../../../lib/mcp-oauth";
import {
  MCP_POPUP_COOKIE,
  MCP_SIGN_IN_COOKIE,
  MCP_SIGN_IN_PATH,
} from "../../../lib/mcp-sign-in-outcome";

/**
 * MCP server mutations: adding one, signing in to one again, refreshing its tool list,
 * and removing it.
 *
 * A server is connected to before it is stored, so the Tools page only ever lists a
 * server that has answered at least once, with the tools it actually has. One that signs
 * in with OAuth is stored when the person comes back from its sign-in page, by the
 * callback route. Secrets are handed to `@voxai/db`, which encrypts them before they are
 * written and never returns them.
 */

const adminOnly = {
  role: "admin",
  denied: { status: "error", message: "Only an owner or admin can manage MCP servers." },
} as const;

const addServerSchema = z.object({
  name: z.string().trim().min(1, "Give the server a name.").max(60, "Use 60 characters or fewer."),
  url: mcpServerUrlSchema,
  authHeaderName: z.string().trim().max(100),
  authValue: z.string().max(4000),
  clientId: z.string().trim().max(500),
  clientSecret: z.string().trim().max(1000),
  /** The sign-in opens in a pop-up from an agent page, which reports back and closes. */
  popup: z.boolean().default(false),
});

export type AddMcpServerInput = z.input<typeof addServerSchema>;

/** What adding a server led to. A redirect sends the browser to the server's sign-in. */
export type AddMcpServerResult = FormActionResult<
  | { readonly status: "added"; readonly toolCount: number }
  | { readonly status: "redirect"; readonly url: string }
  | { readonly status: "needs_client"; readonly message: string }
>;

export async function addMcpServer(input: AddMcpServerInput): Promise<AddMcpServerResult> {
  return runAction(adminOnly, async (context): Promise<AddMcpServerResult> => {
    const parsed = addServerSchema.safeParse(input);
    if (!parsed.success) {
      return {
        status: "invalid",
        message: "Check the highlighted fields.",
        fieldErrors: fieldErrorsFrom(parsed.error.issues),
      };
    }
    const { name, url } = parsed.data;

    // Checked before a sign-in starts, so nobody signs in only to be told the name is taken.
    const existing = await listMcpServers({ workspaceId: context.workspace.id });
    if (existing.some((server) => server.name.toLowerCase() === name.toLowerCase())) {
      const message = `This workspace already has an MCP server called ${name}.`;
      return { status: "invalid", message, fieldErrors: { name: message } };
    }

    // A secret means a header server. The form fills in a header name by default, so an
    // empty secret means "sign in if the server asks", not a half-filled form.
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
    } else {
      const manualClient: ManualClient | null =
        parsed.data.clientId === ""
          ? null
          : { clientId: parsed.data.clientId, clientSecret: parsed.data.clientSecret };
      const started = await startMcpSignIn({
        workspaceId: context.workspace.id,
        serverId: null,
        name,
        url,
        manualClient,
        previousClient: null,
      });
      if (!started.ok) {
        return { status: "error", message: `Could not connect: ${started.error.message}` };
      }
      if (started.value.kind === "redirect") {
        if (parsed.data.popup) {
          (await cookies()).set(MCP_POPUP_COOKIE, "1", {
            httpOnly: true,
            sameSite: "lax",
            secure: serverEnv().APP_URL.startsWith("https:"),
            path: "/api/mcp/oauth",
            maxAge: 15 * 60,
          });
        }
        return { status: "redirect", url: started.value.url };
      }
      if (started.value.kind === "needs_client") {
        return {
          status: "needs_client",
          message:
            "This server only lets apps registered with it sign in. Create one in its developer settings and enter the client ID and secret.",
        };
      }
      // Open: no sign-in needed, so it is added as a server without a secret.
    }

    const tools = await listServerTools({
      url,
      headers: auth === null ? {} : { [auth.headerName]: auth.value },
    });
    if (!tools.ok) {
      return { status: "error", message: `Could not connect: ${tools.error.message}` };
    }

    const created = await createMcpServer({
      workspaceId: context.workspace.id,
      name,
      url,
      auth: { kind: "header", auth },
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

/**
 * Forgets how the last sign-in ended, once the Tools page has told the person, so a reload
 * does not tell them again. No session check: it deletes a cookie in the caller's own
 * browser and reads nothing.
 */
export async function clearMcpSignInOutcome(): Promise<void> {
  (await cookies()).delete({ name: MCP_SIGN_IN_COOKIE, path: MCP_SIGN_IN_PATH });
}

/** Starts a fresh sign-in for a server whose sign-in expired or was revoked. */
export async function signInToMcpServerAgain(
  serverId: string,
): Promise<ActionResult<{ readonly status: "redirect"; readonly url: string }>> {
  return runAction(adminOnly, async (context) => {
    const id = z.string().uuid().safeParse(serverId);
    const server = id.success
      ? await getMcpServerForSignIn({ workspaceId: context.workspace.id, id: id.data })
      : undefined;
    if (server === undefined) {
      return { status: "error", message: "That MCP server is not in this workspace." };
    }
    const started = await startMcpSignIn({
      workspaceId: context.workspace.id,
      serverId: id.success ? id.data : null,
      name: server.name,
      url: server.url,
      manualClient: null,
      previousClient: server.client,
    });
    if (!started.ok) {
      return { status: "error", message: `Could not connect: ${started.error.message}` };
    }
    if (started.value.kind !== "redirect") {
      return {
        status: "error",
        message:
          started.value.kind === "open"
            ? "This server no longer asks for a sign-in. Refresh its tools instead."
            : "This server needs an app registered with it. Remove it and add it again with the app's client ID and secret.",
      };
    }
    return { status: "redirect", url: started.value.url };
  });
}

export async function refreshMcpServer(
  serverId: string,
): Promise<ActionResult<{ readonly status: "refreshed"; readonly toolCount: number }>> {
  return runAction(adminOnly, async (context) => {
    const id = z.string().uuid().safeParse(serverId);
    const [server] = id.success
      ? await getMcpServersForCall({
          workspaceId: context.workspace.id,
          ids: [id.data],
          refresh: oauthRefresher(
            guardedOAuthHttp({
              allowsPrivateNetworks: serverEnv().OUTBOUND_ALLOW_PRIVATE_NETWORKS,
            }),
          ),
        })
      : [];
    if (server === undefined) {
      context.revalidate("/tools");
      return {
        status: "error",
        message: "Could not connect to that server. If it signs in with OAuth, sign in again.",
      };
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
