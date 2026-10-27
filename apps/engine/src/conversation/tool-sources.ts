import { searchProviders, type AgentConfig, type CalendarSchedule } from "@voxai/core";
import { getCredential, getMcpServersForCall, type McpServerForCall } from "@voxai/db";
import {
  calendarFor,
  guardedOAuthHttp,
  oauthRefresher,
  webSearchFor,
  type CalendarAdapter,
  type OutboundPolicy,
  type WebSearchAdapter,
} from "@voxai/providers";
import { log } from "../log.js";
import type { ResolvedProvider } from "./providers.js";

/**
 * The tool sources a call reaches beyond its HTTP tools: the workspace's web search
 * provider, the MCP servers the agent names, and the calendar it books into.
 *
 * Loaded before the call starts, alongside its providers, so nothing on the call's path
 * waits on a credential read. Unlike a missing voice key, a missing search key or an
 * unreadable server does not stop the call: the agent loses that tool and can still hold
 * the conversation, which beats not answering the phone. Each gap is logged so it can be
 * found.
 */

/** The agent's calendar with its key, and the event type, time zone and hours it books in. */
export type CallCalendar = ResolvedProvider<CalendarAdapter> & {
  readonly eventTypeId: string;
  readonly timeZone: string;
  /** Visit length and opening hours, for a calendar with no booking pages (Google). */
  readonly schedule: CalendarSchedule | undefined;
};

export type ToolSources = {
  /** Null when the agent has search off, or the workspace has no search key. */
  readonly webSearch: ResolvedProvider<WebSearchAdapter> | null;
  readonly mcpServers: readonly McpServerForCall[];
  /** Null when the agent has no calendar, or the workspace has no key for it. */
  readonly calendar: CallCalendar | null;
};

export const noToolSources: ToolSources = { webSearch: null, mcpServers: [], calendar: null };

async function loadCalendar(params: {
  readonly workspaceId: string;
  readonly callId: string;
  readonly config: AgentConfig;
}): Promise<CallCalendar | null> {
  const calendar = params.config.calendar;
  if (calendar === undefined) return null;
  const adapter = calendarFor(calendar.provider);
  const credentials = await getCredential({
    workspaceId: params.workspaceId,
    provider: calendar.provider,
  });
  if (adapter === undefined || !credentials.ok) {
    log.warn("This agent books into a calendar the workspace has not connected.", {
      callId: params.callId,
      provider: calendar.provider,
    });
    return null;
  }
  return {
    adapter,
    credentials: credentials.value,
    eventTypeId: calendar.eventTypeId,
    timeZone: calendar.timeZone,
    schedule: calendar.schedule,
  };
}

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
  /** For renewing a signed-in MCP server's token, which goes to a URL its metadata chose. */
  readonly outbound: OutboundPolicy;
}): Promise<ToolSources> {
  const [webSearch, mcpServers, calendar] = await Promise.all([
    params.config.webSearch
      ? loadWebSearch({ workspaceId: params.workspaceId, callId: params.callId })
      : Promise.resolve(null),
    getMcpServersForCall({
      workspaceId: params.workspaceId,
      ids: params.config.mcpServerIds,
      refresh: oauthRefresher(guardedOAuthHttp(params.outbound)),
    }),
    loadCalendar(params),
  ]);
  if (mcpServers.length < params.config.mcpServerIds.length) {
    log.warn("Some of this agent's MCP servers are missing or could not be read.", {
      callId: params.callId,
      wanted: params.config.mcpServerIds.length,
      loaded: mcpServers.length,
    });
  }
  return { webSearch, mcpServers, calendar };
}
