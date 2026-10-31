import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { takeMcpOAuthFlow } from "@voxai/db";
import { serverEnv } from "../../../../../lib/env";
import { finishMcpSignIn } from "../../../../../lib/mcp-oauth";
import {
  MCP_POPUP_COOKIE,
  MCP_SIGN_IN_COOKIE,
  MCP_SIGN_IN_PATH,
  serializeMcpSignInOutcome,
  type McpSignInOutcome,
} from "../../../../../lib/mcp-sign-in-outcome";
import { canAdminister, requireWorkspace } from "../../../../../lib/session";

/**
 * Where an MCP server's sign-in page sends the person back to.
 *
 * The `state` must name a sign-in this workspace started, which `takeMcpOAuthFlow`
 * checks and then forgets, so a code is exchanged once and a callback reached from
 * another workspace's session finds nothing. The outcome goes back to the Tools page in
 * a short-lived cookie rather than the query string, so a crafted link cannot make the
 * page show a message of its author's choosing.
 */

async function backToTools(outcome: McpSignInOutcome): Promise<Response> {
  const jar = await cookies();
  // A sign-in opened in a pop-up from an agent page goes to a page that reports back
  // to it and closes; one opened on the Tools page goes back there.
  const isPopup = jar.get(MCP_POPUP_COOKIE)?.value === "1";
  if (isPopup) jar.delete({ name: MCP_POPUP_COOKIE, path: "/api/mcp/oauth" });
  jar.set(MCP_SIGN_IN_COOKIE, serializeMcpSignInOutcome(outcome), {
    httpOnly: true,
    sameSite: "lax",
    secure: serverEnv().APP_URL.startsWith("https:"),
    path: MCP_SIGN_IN_PATH,
    maxAge: 60,
  });
  const destination = isPopup ? "/tools/connected" : "/tools";
  return NextResponse.redirect(new URL(destination, serverEnv().APP_URL), 303);
}

export async function GET(request: Request): Promise<Response> {
  const { workspace } = await requireWorkspace("/tools");
  if (!canAdminister(workspace.role)) {
    return backToTools({ ok: false, message: "Only an owner or admin can connect MCP servers." });
  }

  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const code = params.get("code");

  if (code === null) {
    // The person declined, or the server refused. Either way the attempt is over.
    await takeMcpOAuthFlow({ workspaceId: workspace.id, state });
    const reason = params.get("error_description") ?? params.get("error");
    return backToTools({
      ok: false,
      message:
        reason === null
          ? "The sign-in was not completed."
          : `The server did not sign you in: ${reason.slice(0, 300)}`,
    });
  }

  const finished = await finishMcpSignIn({ workspaceId: workspace.id, state, code });
  if (!finished.ok) {
    return backToTools({ ok: false, message: finished.error.message });
  }
  return backToTools({
    ok: true,
    name: finished.value.name,
    toolCount: finished.value.toolCount,
  });
}
