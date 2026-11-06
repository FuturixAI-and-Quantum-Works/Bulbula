import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig } from "@voxai/core";
import { builderChecklist, nextStep } from "../components/agent-builder/checklist";
import type { AgentDraft } from "../components/agent-builder/draft";

/** The editor's readiness checklist, from drafts at different stages of setup. */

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

  it("names the providers still to connect, and points at the card where it is done", () => {
    const items = builderChecklist(draft(), new Set());
    const providers = byId(items, "providers");
    assert.equal(providers.isDone, false);
    assert.equal(providers.card, "voice");
    assert.match(providers.label, /^Connect /);
  });

  it("asks for the carrier separately, on the phone card", () => {
    const items = builderChecklist(draft(), new Set(allConnected));
    assert.equal(byId(items, "carrier").isDone, true);

    const withoutCarrier = new Set(allConnected);
    withoutCarrier.delete(defaultAgentConfig.telephonyProvider);
    const missing = byId(builderChecklist(draft(), withoutCarrier), "carrier");
    assert.equal(missing.isDone, false);
    assert.equal(missing.card, "phone");
  });

  it("needs no key for a carrier that takes none", () => {
    const browser = draft({ config: { ...defaultAgentConfig, telephonyProvider: "web" } });
    assert.equal(byId(builderChecklist(browser, new Set()), "carrier").isDone, true);
  });
});

describe("nextStep", () => {
  it("is the first required item still undone, in the order the checklist lists them", () => {
    const step = nextStep(builderChecklist(draft(), allConnected));
    assert.equal(step?.id, "voice");
  });

  it("skips a recommendation", () => {
    const items = builderChecklist(
      draft({
        systemPrompt: "You are Ada.",
        config: {
          ...defaultAgentConfig,
          synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "aarti" },
        },
      }),
      allConnected,
    );
    assert.equal(byId(items, "greeting").isDone, false);
    assert.equal(nextStep(items), undefined);
  });
});
