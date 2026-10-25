import { isMcpToolAllowed, type McpToolChoice } from "@voxai/core";
import type { McpServerForCall } from "@voxai/db";
import { builtinToolNames, type McpCallTool } from "./builtin-tools.js";

/**
 * Turning a call's MCP servers into tools the model can call.
 *
 * An MCP tool's own name may hold characters some providers reject in a function name (a
 * dot, a slash, a space), and two servers may each have a `search`. So the model sees
 * `<server>_<tool>`, reduced to letters, digits and underscores, cut to 64 characters,
 * and made unique; the call keeps the server's own name to send back.
 */

/** The longest function name every provider accepts. */
const MAX_NAME_LENGTH = 64;

/** A tool description is capped: the model reads every one on every turn. */
const MAX_DESCRIPTION_LENGTH = 1000;

function slug(value: string): string {
  const cleaned = value
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return cleaned === "" ? "tool" : cleaned;
}

/** A name that is a valid identifier, under the length limit, and not yet taken. */
function uniqueName(base: string, taken: Set<string>): string {
  const start = /^[A-Za-z_]/.test(base) ? base : `t_${base}`;
  let candidate = start.slice(0, MAX_NAME_LENGTH);
  for (let suffix = 2; taken.has(candidate); suffix += 1) {
    const tail = `_${suffix}`;
    candidate = `${start.slice(0, MAX_NAME_LENGTH - tail.length)}${tail}`;
  }
  taken.add(candidate);
  return candidate;
}

/**
 * A tool's parameter schema as a model expects it: an object schema. A server that sends
 * none, or one that is not an object, gets an empty object schema, which every provider
 * accepts and which lets the model call the tool with no arguments.
 */
function parametersOf(inputSchema: McpCallTool["parameters"]): McpCallTool["parameters"] {
  return inputSchema["type"] === "object" ? inputSchema : { type: "object", properties: {} };
}

/**
 * The tools a call offers from its MCP servers, after the names already taken by the
 * agent's other tools.
 */
export function mcpToolsForCall(
  servers: readonly McpServerForCall[],
  takenNames: Iterable<string>,
  choices: readonly McpToolChoice[] = [],
): readonly McpCallTool[] {
  const taken = new Set([...builtinToolNames, ...takenNames]);
  const tools: McpCallTool[] = [];
  for (const server of servers) {
    for (const tool of server.tools) {
      // Only the tools this agent chose. The model never sees the others, so it
      // cannot call them, and each one left out is fewer tokens on every turn.
      if (!isMcpToolAllowed(choices, server.id, tool.name)) continue;
      const description =
        tool.description.trim() === ""
          ? `The ${tool.name} tool on ${server.name}.`
          : tool.description.trim();
      tools.push({
        kind: "mcp",
        name: uniqueName(`${slug(server.name)}_${slug(tool.name)}`, taken),
        description: description.slice(0, MAX_DESCRIPTION_LENGTH),
        parameters: parametersOf(tool.inputSchema),
        serverId: server.id,
        remoteName: tool.name,
      });
    }
  }
  return tools;
}
