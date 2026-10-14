"use server";

import { runAction } from "../../../../lib/action";
import { loadAgentLifecycleState } from "../../../../lib/agent-lifecycle";
import { serverEnv } from "../../../../lib/env";
import {
  createEngineWebCall,
  type EngineWebCallResult,
} from "../../../../lib/test-call/engine-web-call";

/**
 * Starts a browser test call.
 *
 * The browser cannot hold `ENGINE_INTERNAL_TOKEN`, so this runs on the server: it checks
 * the agent belongs to the caller's workspace, asks the engine for a call, and hands back
 * only the call id and the short-lived media URL. The token is never returned or logged.
 *
 * Next checks the Origin header on every server action, which is the CSRF protection here.
 */

export async function startTestCall(agentId: string): Promise<EngineWebCallResult> {
  return runAction(
    { role: "member", returnTo: `/agents/${agentId}` },
    async ({ db, workspace }): Promise<EngineWebCallResult> => {
      const agent = await loadAgentLifecycleState(db, { workspaceId: workspace.id, agentId });
      if (agent === undefined) {
        return {
          ok: false,
          failure: { kind: "engine_error", message: "This agent was not found." },
        };
      }

      const env = serverEnv();
      return createEngineWebCall({
        baseUrl: env.ENGINE_INTERNAL_URL,
        token: env.ENGINE_INTERNAL_TOKEN,
        request: { workspaceId: workspace.id, agentId },
      });
    },
  );
}
