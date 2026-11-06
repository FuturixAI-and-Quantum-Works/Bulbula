import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig, type AgentConfig } from "@voxai/core";
import {
  abilityLines,
  namesLine,
  type AbilityInput,
} from "../components/agent-builder/ability-lines";
import { withVoice, withVoiceGender } from "../components/agent-builder/config-edits";

/** The one line under each ability, and the edits the voice controls make. */

function input(config: AgentConfig, overrides: Partial<AbilityInput> = {}): AbilityInput {
  return {
    config,
    tools: [],
    knowledgeBases: [],
    mcpServers: [],
    searchProviderName: null,
    ...overrides,
  };
}

describe("namesLine", () => {
  it("lists one or two names outright and counts the rest", () => {
    assert.equal(namesLine(["Guide"]), "Guide");
    assert.equal(namesLine(["Guide", "Timings"]), "Guide, Timings");
    assert.equal(namesLine(["Guide", "Timings", "Fees", "Staff"]), "Guide, Timings and 2 more");
  });
});

describe("abilityLines", () => {
  it("says what each ability does while all of them are off", () => {
    const lines = abilityLines(input(defaultAgentConfig));
    for (const line of Object.values(lines)) {
      assert.equal(line.isOn, false);
      assert.notEqual(line.line, "");
    }
  });

  it("describes a transfer by its number and how it hands over", () => {
    const warm = abilityLines(
      input({
        ...defaultAgentConfig,
        conversation: {
          ...defaultAgentConfig.conversation,
          transfer: { mode: "warm", destination: "+918047112233", callerMessage: "" },
        },
      }),
    );
    assert.deepEqual(warm.transfer, {
      isOn: true,
      line: "To +918047112233 · rings until answered",
    });
  });

  it("asks for the number when a transfer has none yet", () => {
    const lines = abilityLines(
      input({
        ...defaultAgentConfig,
        conversation: {
          ...defaultAgentConfig.conversation,
          transfer: { mode: "warm", destination: "", callerMessage: "" },
        },
      }),
    );
    assert.equal(lines.transfer.isOn, true);
    assert.equal(lines.transfer.line, "Choose the number to hand callers to.");
  });

  it("names the knowledge bases that are attached", () => {
    const lines = abilityLines(
      input(
        { ...defaultAgentConfig, knowledgeBaseIds: ["a", "b", "c"] },
        {
          knowledgeBases: [
            { id: "a", name: "Treatment guide", description: null, status: "ready" },
            { id: "b", name: "Clinic timings", description: null, status: "ready" },
            { id: "c", name: "Fees", description: null, status: "ready" },
          ],
        },
      ),
    );
    assert.deepEqual(lines.knowledge, {
      isOn: true,
      line: "Treatment guide, Clinic timings and 1 more",
    });
  });

  it("counts attached tools when the workspace no longer lists them", () => {
    const lines = abilityLines(input({ ...defaultAgentConfig, toolIds: ["gone"] }));
    assert.deepEqual(lines.tools, { isOn: true, line: "1 tool" });
  });

  it("says when web search has no provider to use", () => {
    const config = { ...defaultAgentConfig, webSearch: true };
    assert.match(abilityLines(input(config)).webSearch.line, /No search provider/);
    assert.equal(
      abilityLines(input(config, { searchProviderName: "Exa" })).webSearch.line,
      "Searches with Exa.",
    );
  });
});

describe("withVoice", () => {
  const chosen = {
    provider: "elevenlabs",
    model: "eleven_turbo_v2_5",
    voiceId: "v1",
    voiceName: "Ananya",
    voiceGender: "female",
  } as const;

  it("moves the provider, model and voice together", () => {
    const next = withVoice(defaultAgentConfig, chosen);
    assert.equal(next.synthesizer.provider, "elevenlabs");
    assert.equal(next.synthesizer.model, "eleven_turbo_v2_5");
    assert.equal(next.synthesizer.voiceId, "v1");
    assert.equal(next.synthesizer.voiceName, "Ananya");
  });

  it("drops a name and gender the catalogue did not give, rather than keep the last voice's", () => {
    const named = withVoice(defaultAgentConfig, chosen);
    const next = withVoice(named, {
      ...chosen,
      voiceId: "v2",
      voiceName: undefined,
      voiceGender: undefined,
    });
    assert.equal(next.synthesizer.voiceId, "v2");
    assert.equal("voiceName" in next.synthesizer, false);
    assert.equal("voiceGender" in next.synthesizer, false);
  });
});

describe("withVoiceGender", () => {
  it("sets the gender and clears it again", () => {
    const set = withVoiceGender(defaultAgentConfig, "male");
    assert.equal(set.synthesizer.voiceGender, "male");
    const cleared = withVoiceGender(set, undefined);
    assert.equal("voiceGender" in cleared.synthesizer, false);
  });
});
