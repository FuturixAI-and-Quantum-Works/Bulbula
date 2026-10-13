import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig } from "@voxai/core";
import { changedPaths, isDirty, type AgentDraft } from "../components/agent-builder/draft";

/**
 * What the save bar counts as an unsaved change.
 *
 * The count is what a person sees ("3 unsaved changes"), so it has to match how they
 * think of their edits: a tag list is one setting, the change note is not a setting,
 * and turning an optional setting on or off is a change.
 */

const saved: AgentDraft = {
  name: "Order Support",
  description: "",
  systemPrompt: "You are Ada.",
  changeNote: "",
  config: defaultAgentConfig,
};

describe("changedPaths", () => {
  it("is empty for identical drafts", () => {
    assert.deepEqual(changedPaths(saved, { ...saved }), []);
  });

  it("names each edited setting by its dotted path", () => {
    const edited: AgentDraft = {
      ...saved,
      systemPrompt: "You are Ada, politely.",
      config: {
        ...saved.config,
        synthesizer: { ...saved.config.synthesizer, voiceId: "aura-2-thalia-en" },
      },
    };

    assert.deepEqual(changedPaths(saved, edited).toSorted(), [
      "config.synthesizer.voiceId",
      "systemPrompt",
    ]);
  });

  it("counts a list that changed as one setting", () => {
    const edited: AgentDraft = {
      ...saved,
      config: {
        ...saved.config,
        transcriber: { ...saved.config.transcriber, keywords: ["refund", "order", "tracking"] },
      },
    };

    assert.deepEqual(changedPaths(saved, edited), ["config.transcriber.keywords"]);
  });

  it("ignores the change note, which describes the save rather than a setting", () => {
    const edited: AgentDraft = { ...saved, changeNote: "Shortened the greeting" };

    assert.deepEqual(changedPaths(saved, edited), []);
    // `isDirty` is deliberately stricter: a typed note is still something to lose.
    assert.equal(isDirty(saved, edited), true);
  });

  it("counts switching an optional setting on", () => {
    const edited: AgentDraft = {
      ...saved,
      config: {
        ...saved.config,
        transcriber: { ...saved.config.transcriber, endOfTurnThreshold: 0.7 },
      },
    };

    assert.deepEqual(changedPaths(saved, edited), ["config.transcriber.endOfTurnThreshold"]);
  });

  it("treats an absent optional field and an explicit undefined as the same", () => {
    const edited: AgentDraft = {
      ...saved,
      config: {
        ...saved.config,
        llm: { ...saved.config.llm, systemPromptSuffix: undefined },
      },
    };

    assert.deepEqual(changedPaths(saved, edited), []);
  });
});
