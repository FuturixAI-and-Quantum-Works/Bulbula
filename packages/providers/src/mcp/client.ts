import {
  appError,
  err,
  jsonValueSchema,
  mcpToolSchema,
  ok,
  type AppError,
  type JsonValue,
  type McpTool,
  type Result,
} from "@voxai/core";
import { z } from "zod";
import { guardedFetch, type OutboundPolicy } from "../outbound/guarded-fetch";

/**
 * A client for MCP servers over the Streamable HTTP transport, for an agent calling a
 * server's tools mid-call.
 *
 * Written against the MCP specification (2025-06-18, Streamable HTTP and the lifecycle
 * and tools sections) rather than taken from the SDK, for the same reason every adapter in
 * this package is: what matters on a phone call is that every request has a hard
 * deadline, and that a URL a tenant typed in cannot reach Bulbula's own network. Both live
 * in `guardedFetch`, which the SDK's own networking would bypass.
 *
 * Only what a voice agent needs is implemented: the initialise handshake, listing tools,
 * and calling one. Requests are POSTs answered with either one JSON message or a short
 * SSE stream that carries the response; server-initiated requests such as sampling are
 * not offered as client capabilities, so a conforming server does not send them. The
 * older HTTP+SSE transport, deprecated in the 2025-03-26 revision, is not supported.
 */

/** The revision this client speaks first. The server may answer with an older one. */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

const CLIENT_INFO = { name: "Bulbula", version: "0.1.0" } as const;

/** A response or an SSE stream is refused past this size. A tool result is read aloud. */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** One HTTP exchange with the server, injectable so tests never touch the network. */
export type McpHttpRequest = {
  readonly url: string;
  readonly method: "POST" | "DELETE";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
};

export type McpHttpResponse = {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
};

export type McpTransport = (request: McpHttpRequest) => Promise<Result<McpHttpResponse>>;

type GuardedRequestDraft = {
  -readonly [Key in keyof Parameters<typeof guardedFetch>[0]]: Parameters<
    typeof guardedFetch
  >[0][Key];
};

/** The production transport: `guardedFetch`, so a server URL cannot reach a private network. */
export function guardedMcpTransport(policy: OutboundPolicy): McpTransport {
  return async (request) => {
    const guarded: GuardedRequestDraft = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      timeoutMs: request.timeoutMs,
      maxBytes: MAX_RESPONSE_BYTES,
      // A redirect would drop the auth header at the first hop to another origin, and a
      // POST is never re-sent across one, so a redirect is reported as the error it is.
      maxRedirects: 0,
      policy,
    };
    if (request.body !== undefined) guarded.body = request.body;
    if (request.signal !== undefined) guarded.signal = request.signal;

    const response = await guardedFetch(guarded);
    if (!response.ok) return response;
    return ok({
      status: response.value.status,
      headers: response.value.headers,
      text: new TextDecoder().decode(response.value.bytes),
    });
  };
}

// ------------------------------------------------------------------ messages

const rpcErrorSchema = z.object({ code: z.number(), message: z.string() });

const rpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).nullish(),
  result: jsonValueSchema.optional(),
  error: rpcErrorSchema.optional(),
});

type RpcResponse = z.infer<typeof rpcResponseSchema>;

const initializeResultSchema = z.object({ protocolVersion: z.string() });

const listToolsResultSchema = z.object({
  tools: z.array(z.unknown()),
  nextCursor: z.string().nullish(),
});

const contentSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.string() }),
]);

const callToolResultSchema = z.object({
  content: z.array(contentSchema).default([]),
  structuredContent: jsonValueSchema.optional(),
  isError: z.boolean().optional(),
});

/** What a tool call returned, reduced to what the model will be told. */
export type McpToolResult = {
  /** The result as text, which is what goes into the conversation. */
  readonly text: string;
  /** The server marked this a failure of the tool rather than of the protocol. */
  readonly isError: boolean;
};

/**
 * The JSON-RPC messages in a response body: one JSON object or a batch for an
 * `application/json` response, or every event's data for an SSE one.
 */
export function parseMessages(contentType: string | null, body: string): readonly unknown[] {
  if (contentType?.includes("text/event-stream") === true) {
    const messages: unknown[] = [];
    // Events are separated by a blank line; an event's data may span several `data:` lines.
    for (const event of body.split(/\r?\n\r?\n/)) {
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data === "") continue;
      try {
        messages.push(JSON.parse(data));
      } catch {
        // A keep-alive or a malformed event says nothing about our request.
      }
    }
    return messages;
  }

  try {
    const parsed: unknown = JSON.parse(body);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

/** The response to request `id` among a body's messages, if there is one. */
function responseFor(messages: readonly unknown[], id: number): RpcResponse | undefined {
  for (const message of messages) {
    const parsed = rpcResponseSchema.safeParse(message);
    if (parsed.success && parsed.data.id === id) return parsed.data;
  }
  return undefined;
}

/**
 * The text a tool result reads as.
 *
 * Text blocks are joined. A block the model cannot use, such as an image, is named rather
 * than dropped, so the model does not tell the caller there was nothing. Structured
 * content stands in when a server sends no text, which the specification allows.
 */
export function resultText(result: z.infer<typeof callToolResultSchema>): string {
  const parts = result.content.map((block) =>
    "text" in block ? block.text : `[${block.type} content omitted]`,
  );
  const text = parts.join("\n").trim();
  if (text !== "") return text;
  return result.structuredContent === undefined ? "" : JSON.stringify(result.structuredContent);
}

// ------------------------------------------------------------------- session

export type McpSession = {
  readonly listTools: (options: CallOptions) => Promise<Result<readonly McpTool[]>>;
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, JsonValue>>,
    options: CallOptions,
  ) => Promise<Result<McpToolResult>>;
  /** Ends the session on the server, best effort. Never fails. */
  readonly close: () => Promise<void>;
};

export type CallOptions = {
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
};

export type OpenMcpSessionParams = {
  readonly url: string;
  /** The server's auth header, when it has one. */
  readonly headers: Readonly<Record<string, string>>;
  readonly transport: McpTransport;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
};

/**
 * The headers one request carries: the server's auth header, the content types, and once
 * the session is open its id and protocol version. Mutable so those last two can be added
 * only when present.
 */
type McpRequestHeaders = { [name: string]: string };

function mcpError(message: string, retryable: boolean): AppError {
  return appError("provider_error", message, { details: { provider: "mcp" }, retryable });
}

/**
 * Connects to a server: the `initialize` request, then the `initialized` notification.
 *
 * The session id and protocol version the server answers with are sent on every later
 * request, as the transport requires. A session the server forgets (it answers 404) is
 * re-established once, transparently, so a server restart mid-call costs one handshake
 * rather than the tool call.
 */
export async function openMcpSession(params: OpenMcpSessionParams): Promise<Result<McpSession>> {
  let nextId = 1;
  let sessionId: string | undefined;
  let protocolVersion = MCP_PROTOCOL_VERSION;

  const headersFor = (isInitialize: boolean): McpHttpRequest["headers"] => {
    const headers: McpRequestHeaders = {};
    Object.assign(headers, params.headers);
    headers["content-type"] = "application/json";
    headers["accept"] = "application/json, text/event-stream";
    if (!isInitialize) headers["mcp-protocol-version"] = protocolVersion;
    if (sessionId !== undefined) headers["mcp-session-id"] = sessionId;
    return headers;
  };

  /** One request, and its response's `result`. */
  const request = async (
    method: string,
    requestParams: JsonValue,
    options: CallOptions,
  ): Promise<Result<{ readonly result: JsonValue; readonly status: number }>> => {
    const id = nextId;
    nextId += 1;
    const sent = await params.transport({
      url: params.url,
      method: "POST",
      headers: headersFor(method === "initialize"),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params: requestParams }),
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    if (!sent.ok) return sent;

    const { status, headers, text } = sent.value;
    if (status === 401 || status === 403) {
      return err(
        appError(
          "credential_missing",
          "The MCP server refused the credentials. Check its auth header on the Tools page.",
          { details: { provider: "mcp", status }, retryable: false },
        ),
      );
    }
    if (status === 404 && sessionId !== undefined) {
      return ok({ result: null, status });
    }
    if (status < 200 || status >= 300) {
      return err(mcpError(`The MCP server returned ${status}.`, status >= 500));
    }

    if (method === "initialize") {
      sessionId = headers.get("mcp-session-id") ?? undefined;
    }

    const response = responseFor(parseMessages(headers.get("content-type"), text), id);
    if (response === undefined) {
      return err(mcpError("The MCP server's response did not answer the request.", true));
    }
    if (response.error !== undefined) {
      return err(mcpError(`The MCP server reported an error: ${response.error.message}`, false));
    }
    return ok({ result: response.result ?? null, status });
  };

  const initialize = async (options: CallOptions): Promise<Result<void>> => {
    sessionId = undefined;
    const answered = await request(
      "initialize",
      { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
      options,
    );
    if (!answered.ok) return answered;
    const parsed = initializeResultSchema.safeParse(answered.value.result);
    if (!parsed.success) {
      return err(mcpError("The MCP server did not complete the handshake.", false));
    }
    protocolVersion = parsed.data.protocolVersion;

    // A notification has no response. The server acknowledges it with 202, which is not
    // worth waiting on for anything but transport failures.
    const notified = await params.transport({
      url: params.url,
      method: "POST",
      headers: headersFor(false),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    if (!notified.ok) return notified;
    return ok(undefined);
  };

  /** A request in an established session, re-initialising once if the server forgot it. */
  const sessionRequest = async (
    method: string,
    requestParams: JsonValue,
    options: CallOptions,
  ): Promise<Result<JsonValue>> => {
    const first = await request(method, requestParams, options);
    if (!first.ok) return first;
    if (first.value.status !== 404) return ok(first.value.result);

    const reconnected = await initialize(options);
    if (!reconnected.ok) return reconnected;
    const second = await request(method, requestParams, options);
    if (!second.ok) return second;
    if (second.value.status === 404) {
      return err(mcpError("The MCP server keeps dropping the session.", true));
    }
    return ok(second.value.result);
  };

  const opened = await initialize({ timeoutMs: params.timeoutMs, signal: params.signal });
  if (!opened.ok) return opened;

  return ok({
    async listTools(options) {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      // Paged, with a ceiling so a server that never stops paging cannot hold us.
      for (let page = 0; page < 10; page += 1) {
        // eslint-disable-next-line no-await-in-loop -- each page needs the previous one's cursor
        const listed = await sessionRequest(
          "tools/list",
          cursor === undefined ? {} : { cursor },
          options,
        );
        if (!listed.ok) return listed;
        const parsed = listToolsResultSchema.safeParse(listed.value);
        if (!parsed.success) {
          return err(mcpError("The MCP server's tool list is not in the expected shape.", false));
        }
        for (const raw of parsed.data.tools) {
          // A tool that does not parse is skipped rather than failing the whole list.
          const tool = mcpToolSchema.safeParse(raw);
          if (tool.success) tools.push(tool.data);
        }
        cursor = parsed.data.nextCursor ?? undefined;
        if (cursor === undefined) break;
      }
      return ok(tools);
    },

    async callTool(name, args, options) {
      const called = await sessionRequest("tools/call", { name, arguments: { ...args } }, options);
      if (!called.ok) return called;
      const parsed = callToolResultSchema.safeParse(called.value);
      if (!parsed.success) {
        return err(mcpError("The MCP server's tool result is not in the expected shape.", false));
      }
      return ok({ text: resultText(parsed.data), isError: parsed.data.isError === true });
    },

    async close() {
      if (sessionId === undefined) return;
      // Best effort: a server that has already let the session go answers 404 or 405,
      // and neither matters to a call that is ending.
      await params.transport({
        url: params.url,
        method: "DELETE",
        headers: headersFor(false),
        timeoutMs: 2_000,
        signal: undefined,
      });
    },
  });
}
