import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServerForCall } from "@voxai/db";
import { mcpToolsForCall } from "./mcp-tools.js";

function server(name: string, tools: McpServerForCall["tools"]): McpServerForCall {
  return { id: `id-${name}`, name, url: "https://mcp.example.com/mcp", headers: {}, tools };
}

test("each tool is named for its server, as a valid function name the server's own name maps back from", () => {
  const [tool] = mcpToolsForCall(
    [
      server("Acme CRM", [
        {
          name: "orders.lookup-by id",
          description: "Find an order.",
          inputSchema: { type: "object" },
        },
      ]),
    ],
    [],
  );
  assert.equal(tool?.name, "acme_crm_orders_lookup_by_id");
  assert.equal(tool?.remoteName, "orders.lookup-by id");
  assert.equal(tool?.serverId, "id-Acme CRM");
  assert.match(tool?.name ?? "", /^[A-Za-z_][A-Za-z0-9_]{0,63}$/);
});

test("an agent is offered only the tools it chose, and every tool of a server it made no choice for", () => {
  const crm = server("CRM", [
    { name: "find_contact", description: "Find.", inputSchema: { type: "object" } },
    { name: "delete_contact", description: "Delete.", inputSchema: { type: "object" } },
  ]);
  const docs = server("Docs", [
    { name: "search", description: "Search.", inputSchema: { type: "object" } },
  ]);
  const tools = mcpToolsForCall([crm, docs], [], [{ serverId: crm.id, tools: ["find_contact"] }]);
  assert.deepEqual(
    tools.map((tool) => tool.remoteName),
    ["find_contact", "search"],
  );

  const none = mcpToolsForCall([crm], [], [{ serverId: crm.id, tools: [] }]);
  assert.equal(none.length, 0);
});

test("names stay unique across servers and never take a builtin's or another tool's", () => {
  const tools = mcpToolsForCall(
    [
      server("x", [{ name: "search", description: "", inputSchema: {} }]),
      server("x", [{ name: "search", description: "", inputSchema: {} }]),
    ],
    ["x_search_2"],
  );
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["x_search", "x_search_3"],
  );
});

test("a tool with no description or object schema still gets usable ones", () => {
  const [tool] = mcpToolsForCall(
    [server("Cal", [{ name: "now", description: " ", inputSchema: {} }])],
    [],
  );
  assert.equal(tool?.description, "The now tool on Cal.");
  assert.deepEqual(tool?.parameters, { type: "object", properties: {} });
});

test("a very long name is cut to 64 characters", () => {
  const [tool] = mcpToolsForCall(
    [server("a".repeat(50), [{ name: "b".repeat(50), description: "", inputSchema: {} }])],
    [],
  );
  assert.equal(tool?.name.length, 64);
});
