import { searchProviders, type AgentConfig } from "@voxai/core";
import { getCredential, getMcpServersForCall, type McpServerForCall } from "@voxai/db";
import { webSearchFor, type WebSearchAdapter } from "@voxai/providers";
import { log } from "../log.js";
import type { ResolvedProvider } from "./providers.js";

/**
 * The tool sources a call reaches beyond its HTTP tools: the workspace's web search
 * provider, and the MCP servers the agent names.
 *
 * Loaded before the call starts, alongside its providers, so nothing on the call's path
 * waits on a credential read. Unlike a missing voice key, a missing search key or an
 * unreadable server does not stop the call: the agent loses that tool and can still hold
 * the conversation, which beats not answering the phone. Each gap is logged so it can be
 * found.
 */

export type ToolSources = {
  /** Null when the agent has search off, or the workspace has no search key. */
  readonly webSearch: ResolvedProvider<WebSearchAdapter> | null;
  readonly mcpServers: readonly McpServerForCall[];
};

export const noToolSources: ToolSources = { webSearch: null, mcpServers: [] };

async function loadWebSearch(params: {
  readonly workspaceId: string;
  readonly callId: string;
}): Promise<ResolvedProvider<WebSearchAdapter> | null> {
  // The first runnable search provider the workspace has a key for. There is one today;
  // the agent does not choose between them.
  for (const provider of searchProviders) {
    const adapter = provider.runnable ? webSearchFor(provider.id) : undefined;
    if (adapter === undefined) continue;
    // eslint-disable-next-line no-await-in-loop -- stops at the first provider with a key
    const credentials = await getCredential({
      workspaceId: params.workspaceId,
      provider: provider.id,
    });
    if (credentials.ok) return { adapter, credentials: credentials.value };
  }
  log.warn("Web search is on for this agent, but the workspace has no search provider connected.", {
    callId: params.callId,
  });
  return null;
}

export async function loadToolSources(params: {
  readonly workspaceId: string;
  readonly callId: string;
  readonly config: AgentConfig;
}): Promise<ToolSources> {
  const [webSearch, mcpServers] = await Promise.all([
    params.config.webSearch
      ? loadWebSearch({ workspaceId: params.workspaceId, callId: params.callId })
      : Promise.resolve(null),
    getMcpServersForCall({ workspaceId: params.workspaceId, ids: params.config.mcpServerIds }),
  ]);
  if (mcpServers.length < params.config.mcpServerIds.length) {
    log.warn("Some of this agent's MCP servers are missing or could not be read.", {
      callId: params.callId,
      wanted: params.config.mcpServerIds.length,
      loaded: mcpServers.length,
    });
  }
  return { webSearch, mcpServers };
}
