import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { defaultAgentConfig, type HttpBinding, type Tool } from "@voxai/core";
import { guardedToolFetch } from "./tool-fetch.js";
import { executeTool, type ToolExecution } from "./tools.js";

/**
 * An HTTP tool's URL is written by a workspace admin and can be filled by the model's
 * arguments, so the engine runs it through the guarded fetch. These drive `executeTool`
 * end to end with that fetch; the refusals never connect anywhere.
 */

let server: Server;
let port = 0;

before(async () => {
  server = createServer((_incoming, outgoing) => {
    outgoing.writeHead(200, { "content-type": "application/json" });
    outgoing.end('{"status":"shipped"}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: a server listening on a TCP host and port reports an `AddressInfo`, never the
  // string form, which is only for pipes and Unix sockets.
  port = (server.address() as AddressInfo).port;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const now = Date.now();

function httpTool(http: Partial<HttpBinding>): Tool {
  return {
    kind: "http",
    id: "11111111-1111-4111-8111-111111111111",
    workspaceId: "22222222-2222-4222-8222-222222222222",
    name: "lookup_order",
    description: "Look up an order.",
    parameters: { type: "object", properties: { host: { type: "string" } } },
    http: {
      method: "GET",
      url: "https://api.example.com/orders",
      headers: {},
      query: {},
      timeoutMs: 5_000,
      argumentsIn: "none",
      ...http,
    },
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
}

function resultContent(execution: ToolExecution): string {
  assert.equal(execution.outcome.kind, "result");
  return execution.outcome.kind === "result" ? execution.outcome.content : "";
}

test("a tool pointed at the cloud metadata address fails without reaching it", async () => {
  const execution = await executeTool({
    tool: httpTool({ url: "http://169.254.169.254/latest/meta-data/" }),
    toolArguments: {},
    variables: {},
    config: defaultAgentConfig,
    fetch: guardedToolFetch({ outbound: { allowsPrivateNetworks: false } }),
    signal: new AbortController().signal,
  });

  assert.ok(resultContent(execution).startsWith("The lookup_order tool failed:"));
  assert.ok(!(execution.invocation.errorMessage ?? "").includes("169.254"));
});

test("a model argument cannot steer a URL placeholder into the private network", async () => {
  const execution = await executeTool({
    tool: httpTool({ url: "https://{host}/x" }),
    toolArguments: { host: "internal.test" },
    variables: {},
    config: defaultAgentConfig,
    fetch: guardedToolFetch({
      outbound: { allowsPrivateNetworks: false },
      resolveHost: async () => [{ address: "10.0.0.5", family: 4 }],
    }),
    signal: new AbortController().signal,
  });

  assert.ok(resultContent(execution).startsWith("The lookup_order tool failed:"));
  assert.ok(!(execution.invocation.errorMessage ?? "").includes("10.0.0.5"));
});

test("with private networks allowed, a tool reaches a local service", async () => {
  const execution = await executeTool({
    tool: httpTool({ url: `http://127.0.0.1:${port}/orders` }),
    toolArguments: {},
    variables: {},
    config: defaultAgentConfig,
    fetch: guardedToolFetch({ outbound: { allowsPrivateNetworks: true } }),
    signal: new AbortController().signal,
  });

  assert.equal(resultContent(execution), '{"status":"shipped"}');
  assert.equal(execution.invocation.errorMessage, undefined);
});
