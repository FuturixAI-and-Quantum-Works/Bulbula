import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAgentConfig, type AgentConfig } from "@voxai/core";
import { builtinTools, toolsForCall, type CallBuiltinTool } from "./builtin-tools.js";

const transfer = { mode: "cold", destination: "+14155550199" } as const;

function config(overrides: Partial<AgentConfig["conversation"]>, languages: string[] = []) {
  return {
    ...defaultAgentConfig,
    additionalLanguages: languages,
    conversation: { ...defaultAgentConfig.conversation, ...overrides },
  } satisfies AgentConfig;
}

/** An `end_call` row a workspace attached itself, with its own wording. */
const workspaceEndCall: CallBuiltinTool = {
  kind: "builtin",
  builtin: "end_call",
  name: "end_call",
  description: "Hang up politely.",
  parameters: { type: "object", properties: {} },
};

function names(agent: AgentConfig): string[] {
  return toolsForCall(agent, []).map((tool) => tool.name);
}

test("each config switch offers exactly its builtin", () => {
  assert.deepEqual(names(config({ allowModelHangup: false })), []);
  assert.deepEqual(names(config({})), ["end_call"]);
  assert.deepEqual(names(config({ allowModelHangup: false, transfer })), ["transfer_call"]);
  assert.deepEqual(names(config({ allowModelHangup: false }, ["hi-IN"])), ["switch_language"]);
});

test("a workspace tool keeps its name, and the builtin of the same name is not added twice", () => {
  const tools = toolsForCall(config({ transfer }), [workspaceEndCall]);

  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["end_call", "transfer_call"],
  );
  assert.equal(tools[0]?.description, "Hang up politely.");
});

test("a workspace end_call row still cannot hang up an agent that is not allowed to", () => {
  const decision = builtinTools.end_call.handle({
    tool: workspaceEndCall,
    args: { reason: "done" },
    config: config({ allowModelHangup: false }),
  });

  assert.equal(decision.ok, false);
});

test("switch_language refuses a language the agent does not speak", () => {
  const decision = builtinTools.switch_language.handle({
    tool: workspaceEndCall,
    args: { language: "fr-FR" },
    config: config({}, ["hi-IN"]),
  });

  assert.deepEqual(decision, { ok: false, reason: "this agent does not speak fr-FR" });
});
