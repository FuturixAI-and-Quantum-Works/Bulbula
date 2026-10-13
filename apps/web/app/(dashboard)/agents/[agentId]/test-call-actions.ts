"use server";

import { serverEnv } from "../../../../lib/env";
import { createEngineWebCall } from "../../../../lib/test-call/engine-web-call";
import type { StartFailure } from "../../../../lib/test-call/failure";
import { assertWorkspaceOwns, requireWorkspace } from "../../../../lib/session";

/**
 * Starts a browser test call.
 *
 * The browser cannot hold `ENGINE_INTERNAL_TOKEN`, so this runs on the server: it checks
 * the agent belongs to the caller's workspace, asks the engine for a call, and hands back
 * only the call id and the short-lived media URL. The token is never returned or logged.
 *
 * Next checks the Origin header on every server action, which is the CSRF protection here.
 */

export type StartTestCallResult =
  | { readonly ok: true; readonly callId: string; readonly mediaUrl: string }
  | { readonly ok: false; readonly failure: StartFailure };

export async function startTestCall(agentId: string): Promise<StartTestCallResult> {
  const { workspace } = await requireWorkspace(`/agents/${agentId}`);

  const owned = await assertWorkspaceOwns(workspace.id, "agent", agentId);
  if (!owned) {
    return { ok: false, failure: { kind: "engine_error", message: "This agent was not found." } };
  }

  const env = serverEnv();
  return createEngineWebCall({
    baseUrl: env.ENGINE_INTERNAL_URL,
    token: env.ENGINE_INTERNAL_TOKEN,
    request: { workspaceId: workspace.id, agentId },
  });
}
