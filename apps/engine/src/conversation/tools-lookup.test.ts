import assert from "node:assert/strict";
import { test } from "node:test";
import { appError, defaultAgentConfig, err, ok } from "@voxai/core";
import { webSearchTool, type McpCallTool } from "./builtin-tools.js";
import { executeTool, SEARCH_RESULT_REMINDER, type ToolFetch, type ToolRuntime } from "./tools.js";

/** Web search and MCP tools through `executeTool`, with their network faked. */

const noFetch: ToolFetch = async () => {
  throw new Error("no HTTP tool runs in these tests");
};

const mcpTool: McpCallTool = {
  kind: "mcp",
  name: "crm_lookup_order",
  description: "Find an order.",
  parameters: { type: "object" },
  serverId: "server-1",
  remoteName: "lookup-order",
};

function run(tool: Parameters<typeof executeTool>[0]["tool"], runtime: ToolRuntime, args = {}) {
  let clock = 0;
  return executeTool({
    tool,
    toolArguments: args,
    config: defaultAgentConfig,
    variables: {},
    fetch: noFetch,
    signal: new AbortController().signal,
    runtime,
    now: () => {
      clock += 100;
      return clock;
    },
  });
}

test("an MCP tool is called by the server's own name, and its text goes to the model", async () => {
  const calls: unknown[] = [];
  const execution = await run(
    mcpTool,
    {
      mcp: async (call) => {
        calls.push({ serverId: call.serverId, name: call.name, args: call.args });
        return ok({ text: "Order 42 ships tomorrow.", isError: false });
      },
    },
    { order: "42" },
  );
  assert.deepEqual(calls, [{ serverId: "server-1", name: "lookup-order", args: { order: "42" } }]);
  assert.deepEqual(execution.outcome, { kind: "result", content: "Order 42 ships tomorrow." });
  assert.equal(execution.invocation.durationMs, 100);
});

test("an MCP tool's own failure and an unreachable server are both told to the model", async () => {
  const refused = await run(mcpTool, {
    mcp: async () => ok({ text: "No such order.", isError: true }),
  });
  assert.deepEqual(refused.outcome, {
    kind: "result",
    content: "The crm_lookup_order tool failed: No such order.",
  });
  assert.equal(refused.invocation.errorMessage, "No such order.");

  const unreachable = await run(mcpTool, {
    mcp: async () => err(appError("provider_timeout", "it did not respond", { retryable: true })),
  });
  assert.match(
    unreachable.outcome.kind === "result" ? unreachable.outcome.content : "",
    /did not respond/,
  );
});

test("a long MCP result is cut short before the model reads it", async () => {
  const execution = await run(mcpTool, {
    mcp: async () => ok({ text: "x".repeat(10_000), isError: false }),
  });
  const content = execution.outcome.kind === "result" ? execution.outcome.content : "";
  assert.ok(content.length < 3_100);
  assert.match(content, /cut short\)$/);
});

test("web search results reach the model as a short numbered list", async () => {
  const execution = await run(
    webSearchTool,
    {
      webSearch: async ({ query }) => {
        assert.equal(query, "FuturixAI pricing");
        return ok([
          {
            title: "Pricing",
            url: "https://futurixai.com/pricing",
            snippet: "Plans start at ₹999.",
            publishedDate: "2026-09-01T00:00:00Z",
          },
          { title: "About", url: "https://futurixai.com", snippet: "Enterprise AI." },
        ]);
      },
    },
    { query: " FuturixAI pricing " },
  );
  assert.deepEqual(execution.outcome, {
    kind: "result",
    content: `1. Pricing (2026-09-01): Plans start at ₹999.\n2. About: Enterprise AI.\n${SEARCH_RESULT_REMINDER}`,
  });
});

test("a search with no results says so, and one with no query never searches", async () => {
  const empty = await run(webSearchTool, { webSearch: async () => ok([]) }, { query: "x" });
  assert.match(empty.outcome.kind === "result" ? empty.outcome.content : "", /found nothing/);

  let searched = false;
  const noQuery = await run(webSearchTool, {
    webSearch: async () => {
      searched = true;
      return ok([]);
    },
  });
  assert.equal(searched, false);
  assert.match(noQuery.outcome.kind === "result" ? noQuery.outcome.content : "", /no search query/);
});
