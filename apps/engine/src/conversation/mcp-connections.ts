import { appError, err, type JsonValue, type Result } from "@voxai/core";
import type { McpServerForCall } from "@voxai/db";
import {
  openMcpSession,
  type McpSession,
  type McpToolResult,
  type McpTransport,
} from "@voxai/providers";
import { log } from "../log.js";

/**
 * One call's connections to its MCP servers.
 *
 * Opened as the call starts, in the background, so the handshake has usually finished
 * before the model first reaches for a tool; the caller does not wait for it. A server
 * that could not be reached then is tried again on the first call to one of its tools, so
 * a slow start costs one tool call's latency rather than the server for the whole call.
 */

/** Ceiling on the handshake, which runs before anyone is waiting on it. */
const CONNECT_TIMEOUT_MS = 5_000;

export type McpConnectionsParams = {
  readonly servers: readonly McpServerForCall[];
  readonly transport: McpTransport;
  /** The call's own signal: when it fires there is nobody left to answer. */
  readonly signal: AbortSignal;
};

export class McpConnections {
  private readonly params: McpConnectionsParams;
  private readonly sessions = new Map<string, Promise<Result<McpSession>>>();

  constructor(params: McpConnectionsParams) {
    this.params = params;
  }

  /** Starts every server's handshake. Never waits and never throws. */
  warm(): void {
    for (const server of this.params.servers) void this.sessionFor(server.id);
  }

  /** Calls one tool, connecting first if the server is not connected yet. */
  async callTool(params: {
    readonly serverId: string;
    readonly name: string;
    readonly args: Readonly<Record<string, JsonValue>>;
    readonly timeoutMs: number;
    readonly signal: AbortSignal;
  }): Promise<Result<McpToolResult>> {
    const session = await this.sessionFor(params.serverId);
    if (!session.ok) return session;
    return session.value.callTool(params.name, params.args, {
      timeoutMs: params.timeoutMs,
      signal: params.signal,
    });
  }

  /** Ends every session that opened. Best effort, for a call that is over. */
  async close(): Promise<void> {
    const opened = await Promise.all(this.sessions.values());
    await Promise.all(opened.map((session) => (session.ok ? session.value.close() : undefined)));
    this.sessions.clear();
  }

  /**
   * The server's session, opening it when there is none or the last attempt failed.
   *
   * A failed attempt is forgotten as soon as it settles, so the next tool call retries
   * rather than inheriting the failure for the rest of the call.
   */
  private sessionFor(serverId: string): Promise<Result<McpSession>> {
    const existing = this.sessions.get(serverId);
    if (existing !== undefined) return existing;

    const server = this.params.servers.find((candidate) => candidate.id === serverId);
    if (server === undefined) {
      return Promise.resolve(
        err(
          appError("not_found", "That MCP server is not connected to this agent.", {
            retryable: false,
          }),
        ),
      );
    }

    const opening = openMcpSession({
      url: server.url,
      headers: server.headers,
      transport: this.params.transport,
      timeoutMs: CONNECT_TIMEOUT_MS,
      signal: this.params.signal,
    }).then((session) => {
      if (!session.ok) {
        // The server's name and the error's own message, never the URL or the header.
        log.warn("An MCP server could not be reached.", {
          server: server.name,
          errorCode: session.error.code,
          errorMessage: session.error.message,
        });
        this.sessions.delete(serverId);
      }
      return session;
    });
    this.sessions.set(serverId, opening);
    return opening;
  }
}
