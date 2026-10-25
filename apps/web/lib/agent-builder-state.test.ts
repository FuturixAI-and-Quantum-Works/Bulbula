import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig } from "@voxai/core";
import {
  interpretSaveResult,
  standingErrors,
  versionAdoption,
  type AgentDraft,
  type SaveFailure,
} from "../components/agent-builder/draft";

/** The agent builder's save and error decisions, without rendering the builder. */

const draft: AgentDraft = {
  name: "Front desk",
  description: "",
  systemPrompt: "Be brief.",
  changeNote: "Tightened the greeting",
  config: defaultAgentConfig,
};

function failure(fieldErrors: SaveFailure["fieldErrors"], message = "Refused."): SaveFailure {
  return { draft, message, fieldErrors };
}

describe("standingErrors", () => {
  it("has nothing to show without a failure", () => {
    assert.deepEqual(standingErrors(null, draft), { fieldErrors: {}, message: null });
  });

  it("clears an edited field's error and keeps an untouched one", () => {
    const refused = failure({ name: "Taken.", "config.llm.model": "Pick a model." });
    const edited = { ...draft, name: "Front desk 2" };
    assert.deepEqual(standingErrors(refused, edited).fieldErrors, {
      "config.llm.model": "Pick a model.",
    });
  });

  it("keeps a message-only failure until any edit", () => {
    const refused = failure({}, "This agent has been archived, so it cannot be saved.");
    assert.equal(
      standingErrors(refused, draft).message,
      "This agent has been archived, so it cannot be saved.",
    );
    assert.equal(standingErrors(refused, { ...draft, systemPrompt: "Be kind." }).message, null);
  });

  it("states one remaining error outright", () => {
    const refused = failure({ name: "Taken.", "config.llm.model": "Pick a model." });
    assert.equal(standingErrors(refused, { ...draft, name: "Other" }).message, "Pick a model.");
  });

  it("counts several remaining errors", () => {
    const refused = failure({ name: "Taken.", "config.llm.model": "Pick a model." });
    assert.equal(
      standingErrors(refused, draft).message,
      "2 fields need attention before this can be saved.",
    );
  });
});

describe("interpretSaveResult", () => {
  const invalid = (path: string) =>
    interpretSaveResult(
      { status: "invalid", message: "Check it.", fieldErrors: { [path]: "Wrong." } },
      draft,
    );

  it("sends a prompt-suffix error to the Behaviour section", () => {
    const outcome = invalid("config.llm.systemPromptSuffix");
    assert.equal(outcome.kind === "invalid" && outcome.section, "behaviour");
  });

  it("sends a model error to the Voice and model section", () => {
    const outcome = invalid("config.llm.model");
    assert.equal(outcome.kind === "invalid" && outcome.section, "voice");
  });

  it("records a refusal with no field errors", () => {
    assert.deepEqual(
      interpretSaveResult({ status: "error", message: "That agent no longer exists." }, draft),
      {
        kind: "error",
        failure: { draft, message: "That agent no longer exists.", fieldErrors: {} },
      },
    );
  });

  it("clears the change note after a save", () => {
    const outcome = interpretSaveResult({ status: "saved", version: 4 }, draft);
    assert.equal(outcome.kind, "saved");
    if (outcome.kind === "saved") {
      assert.equal(outcome.version, 4);
      assert.equal(outcome.nextDraft.changeNote, "");
      assert.equal(outcome.nextDraft.systemPrompt, draft.systemPrompt);
    }
  });
});

describe("versionAdoption", () => {
  it("does nothing while the version is unchanged", () => {
    assert.equal(versionAdoption(3, 3, true), "unchanged");
  });

  it("keeps a dirty draft when the version moves", () => {
    assert.equal(versionAdoption(4, 3, true), "track");
  });

  it("adopts the server's draft when the version moves under a clean one", () => {
    assert.equal(versionAdoption(4, 3, false), "adopt");
  });
});
