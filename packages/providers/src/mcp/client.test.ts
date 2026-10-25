import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonValueSchema, ok, type JsonValue } from "@voxai/core";
import { z } from "zod";
import {
  openMcpSession,
  parseMessages,
  type McpHttpRequest,
  type McpHttpResponse,
  type McpTransport,
} from "./client";

/**
 * The MCP client against a scripted server: the handshake, paging, both response
 * encodings, tool results, and a session the server forgets.
 */

const bodySchema = z.object({
  id: z.number().optional(),
  method: z.string(),
  params: jsonValueSchema.default(null),
});

type Handler = (method: string, params: JsonValue, request: McpHttpRequest) => McpHttpResponse;

function json(id: number | undefined, result: JsonValue, headers: Record<string, string> = {}) {
  return {
    status: 200,
    headers: new Headers({ "content-type": "application/json", ...headers }),
    text: JSON.stringify({ jsonrpc: "2.0", id, result }),
  };
}

function fakeServer(handle: Handler) {
  const requests: McpHttpRequest[] = [];
  const transport: McpTransport = async (request) => {
    requests.push(request);
    if (request.method === "DELETE") {
      return ok({ status: 200, headers: new Headers(), text: "" });
    }
    const body = bodySchema.parse(JSON.parse(request.body ?? "{}"));
    if (body.id === undefined) {
      return ok({ status: 202, headers: new Headers(), text: "" });
    }
    return ok(handle(body.method, body.params, request));
  };
  return { transport, requests };
}

const options = { timeoutMs: 1_000, signal: undefined };

function initializeAnswer(id: number) {
  return json(
    id,
    { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "t" } },
    {
      "mcp-session-id": "session-1",
    },
  );
}

function idOf(request: McpHttpRequest): number {
  return bodySchema.parse(JSON.parse(request.body ?? "{}")).id ?? 0;
}

test("the handshake sends initialize then initialized, and later requests carry the session", async () => {
  const server = fakeServer((method, _params, request) =>
    method === "initialize"
      ? initializeAnswer(idOf(request))
      : json(idOf(request), { tools: [{ name: "lookup_order", inputSchema: { type: "object" } }] }),
  );

  const session = await openMcpSession({
    url: "https://mcp.example.com/mcp",
    headers: { authorization: "Bearer secret" },
    transport: server.transport,
    ...options,
  });
  assert.ok(session.ok);
  const tools = await session.value.listTools(options);

  assert.deepEqual(
    server.requests.map((request) => bodySchema.parse(JSON.parse(request.body ?? "{}")).method),
    ["initialize", "notifications/initialized", "tools/list"],
  );
  const list = server.requests[2];
  assert.equal(list?.headers["mcp-session-id"], "session-1");
  assert.equal(list?.headers["mcp-protocol-version"], "2025-03-26", "the server's version is used");
  assert.equal(list?.headers["authorization"], "Bearer secret");
  assert.ok(tools.ok);
  assert.deepEqual(tools.value, [
    { name: "lookup_order", description: "", inputSchema: { type: "object" } },
  ]);
});

test("a tool list is followed across pages", async () => {
  const server = fakeServer((method, params, request) => {
    if (method === "initialize") return initializeAnswer(idOf(request));
    const cursor = z.object({ cursor: z.string().optional() }).parse(params).cursor;
    return cursor === undefined
      ? json(idOf(request), { tools: [{ name: "a" }], nextCursor: "page-2" })
      : json(idOf(request), { tools: [{ name: "b" }] });
  });
  const session = await openMcpSession({
    url: "https://mcp.example.com/mcp",
    headers: {},
    transport: server.transport,
    ...options,
  });
  assert.ok(session.ok);
  const tools = await session.value.listTools(options);
  assert.ok(tools.ok);
  assert.deepEqual(
    tools.value.map((tool) => tool.name),
    ["a", "b"],
  );
});

test("a tool result streamed as SSE is read, with text joined and other content named", async () => {
  const server = fakeServer((method, _params, request) => {
    if (method === "initialize") return initializeAnswer(idOf(request));
    const message = JSON.stringify({
      jsonrpc: "2.0",
      id: idOf(request),
      result: {
        content: [
          { type: "text", text: "Order 42 ships tomorrow." },
          { type: "image", data: "…", mimeType: "image/png" },
        ],
      },
    });
    return {
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      text: `event: message\ndata: ${message}\n\n`,
    };
  });
  const session = await openMcpSession({
    url: "https://mcp.example.com/mcp",
    headers: {},
    transport: server.transport,
    ...options,
  });
  assert.ok(session.ok);
  const result = await session.value.callTool("lookup_order", { order: "42" }, options);
  assert.deepEqual(result, {
    ok: true,
    value: { text: "Order 42 ships tomorrow.\n[image content omitted]", isError: false },
  });
});

test("a session the server forgot is re-established once, and the call still succeeds", async () => {
  let forgotten = false;
  const server = fakeServer((method, _params, request) => {
    if (method === "initialize") return initializeAnswer(idOf(request));
    if (!forgotten) {
      forgotten = true;
      return { status: 404, headers: new Headers(), text: "" };
    }
    return json(idOf(request), { content: [{ type: "text", text: "ok" }], isError: false });
  });
  const session = await openMcpSession({
    url: "https://mcp.example.com/mcp",
    headers: {},
    transport: server.transport,
    ...options,
  });
  assert.ok(session.ok);
  const result = await session.value.callTool("ping", {}, options);
  assert.ok(result.ok);
  assert.equal(result.value.text, "ok");
  const initializes = server.requests.filter((request) =>
    (request.body ?? "").includes('"initialize"'),
  );
  assert.equal(initializes.length, 2);
});

test("refused credentials are a credential error, and a JSON-RPC error carries its message", async () => {
  const refused = fakeServer(() => ({ status: 401, headers: new Headers(), text: "" }));
  const session = await openMcpSession({
    url: "https://mcp.example.com/mcp",
    headers: {},
    transport: refused.transport,
    ...options,
  });
  assert.equal(session.ok ? undefined : session.error.code, "credential_missing");

  const failing = fakeServer((method, _params, request) =>
    method === "initialize"
      ? initializeAnswer(idOf(request))
      : {
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: idOf(request),
            error: { code: -32602, message: "Unknown tool: nope" },
          }),
        },
  );
  const opened = await openMcpSession({
    url: "https://mcp.example.com/mcp",
    headers: {},
    transport: failing.transport,
    ...options,
  });
  assert.ok(opened.ok);
  const result = await opened.value.callTool("nope", {}, options);
  assert.match(result.ok ? "" : result.error.message, /Unknown tool: nope/);
});

test("parseMessages reads a JSON batch and multi-line SSE data", () => {
  assert.equal(parseMessages("application/json", '[{"a":1},{"b":2}]').length, 2);
  assert.deepEqual(
    parseMessages("text/event-stream", 'data: {"a":\ndata: 1}\n\n: keep-alive\n\n'),
    [{ a: 1 }],
  );
});
