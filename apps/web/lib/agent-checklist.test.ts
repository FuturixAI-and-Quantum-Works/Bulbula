import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig } from "@voxai/core";
import { builderChecklist } from "../components/agent-builder/checklist";
import type { AgentDraft } from "../components/agent-builder/draft";

/** The Basics tab's checklist, from drafts at different stages of setup. */

function draft(overrides: Partial<AgentDraft> = {}): AgentDraft {
  return {
    name: "Support",
    description: "",
    systemPrompt: "",
    changeNote: "",
    config: defaultAgentConfig,
    ...overrides,
  };
}

/** Every provider the default config names, as if all were connected. */
const allConnected = new Set([
  defaultAgentConfig.transcriber.provider,
  defaultAgentConfig.llm.provider,
  defaultAgentConfig.synthesizer.provider,
  defaultAgentConfig.telephonyProvider,
]);

function byId(items: ReturnType<typeof builderChecklist>, id: string) {
  const item = items.find((entry) => entry.id === id);
  assert.ok(item, `the checklist has a ${id} item`);
  return item;
}

describe("builderChecklist", () => {
  it("asks a new agent for a voice and a prompt, and recommends a greeting", () => {
    const items = builderChecklist(draft(), allConnected);
    assert.equal(byId(items, "voice").isDone, false);
    assert.equal(byId(items, "prompt").isDone, false);
    assert.equal(byId(items, "greeting").isDone, false);
    assert.equal(byId(items, "greeting").isRequired, false, "a greeting is only recommended");
  });

  it("ticks items off as the draft fills in, naming the chosen voice", () => {
    const items = builderChecklist(
      draft({
        systemPrompt: "You are Ada.",
        config: {
          ...defaultAgentConfig,
          synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "aarti", voiceName: "Aarti" },
          conversation: { ...defaultAgentConfig.conversation, welcomeMessage: "Namaste!" },
        },
      }),
      allConnected,
    );
    assert.ok(items.every((item) => item.isDone));
    assert.equal(byId(items, "voice").label, "Voice chosen: Aarti");
  });

  it("names the providers still to connect, and sends that one item elsewhere", () => {
    const items = builderChecklist(draft(), new Set());
    const providers = byId(items, "providers");
    assert.equal(providers.isDone, false);
    assert.equal(providers.isDoneElsewhere, true);
    assert.match(providers.label, /^Connect /);
    assert.ok(
      items.filter((item) => item.id !== "providers").every((item) => !item.isDoneElsewhere),
    );
  });
});
