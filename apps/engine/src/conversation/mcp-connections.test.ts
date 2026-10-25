import assert from "node:assert/strict";
import { test } from "node:test";
import { ok } from "@voxai/core";
import type { McpTransport } from "@voxai/providers";
import { McpConnections } from "./mcp-connections.js";

/** One call's MCP connections against a scripted server. */

const server = {
  id: "server-1",
  name: "CRM",
  url: "https://mcp.example.com/mcp",
  headers: { authorization: "Bearer t" },
  tools: [],
};

/** A server that is down for the first `downFor` requests, then answers every method. */
function flakyServer(downFor: number) {
  const methods: string[] = [];
  let remaining = downFor;
  const transport: McpTransport = async (request) => {
    if (remaining > 0) {
      remaining -= 1;
      return ok({ status: 503, headers: new Headers(), text: "" });
    }
    const body: { id?: number; method?: string } = JSON.parse(request.body ?? "{}");
    methods.push(body.method ?? request.method);
    if (body.id === undefined) return ok({ status: 202, headers: new Headers(), text: "" });
    const result =
      body.method === "initialize"
        ? { protocolVersion: "2025-06-18" }
        : { content: [{ type: "text", text: "done" }] };
    return ok({
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result }),
    });
  };
  return { transport, methods };
}

test("a server that was down when the call started is retried on the first tool call", async () => {
  const flaky = flakyServer(1);
  const connections = new McpConnections({
    servers: [server],
    transport: flaky.transport,
    signal: new AbortController().signal,
  });

  connections.warm();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const result = await connections.callTool({
    serverId: "server-1",
    name: "lookup",
    args: {},
    timeoutMs: 1_000,
    signal: new AbortController().signal,
  });

  assert.deepEqual(result, { ok: true, value: { text: "done", isError: false } });
  assert.deepEqual(flaky.methods, ["initialize", "notifications/initialized", "tools/call"]);
});

test("one session serves every tool call, and closing ends it", async () => {
  const healthy = flakyServer(0);
  const connections = new McpConnections({
    servers: [server],
    transport: healthy.transport,
    signal: new AbortController().signal,
  });
  const call = () =>
    connections.callTool({
      serverId: "server-1",
      name: "lookup",
      args: {},
      timeoutMs: 1_000,
      signal: new AbortController().signal,
    });

  await call();
  await call();
  await connections.close();

  assert.deepEqual(healthy.methods, [
    "initialize",
    "notifications/initialized",
    "tools/call",
    "tools/call",
  ]);
});

test("a server the agent does not name is refused without a request", async () => {
  const healthy = flakyServer(0);
  const connections = new McpConnections({
    servers: [server],
    transport: healthy.transport,
    signal: new AbortController().signal,
  });
  const result = await connections.callTool({
    serverId: "someone-else",
    name: "x",
    args: {},
    timeoutMs: 1_000,
    signal: new AbortController().signal,
  });
  assert.equal(result.ok, false);
  assert.equal(healthy.methods.length, 0);
});
