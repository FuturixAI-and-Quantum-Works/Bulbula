import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig } from "@voxai/core";
import {
  cardForPath,
  cardsForPaths,
  fieldLabel,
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

  it("sends a prompt-suffix error to the Prompt section", () => {
    const outcome = invalid("config.llm.systemPromptSuffix");
    assert.equal(outcome.kind === "invalid" && outcome.section, "prompt");
  });

  it("sends a provider's model choice to Voice, where the providers are chosen", () => {
    const outcome = invalid("config.llm.model");
    assert.equal(outcome.kind === "invalid" && outcome.section, "voice");
  });

  it("sends the model's own tuning to the Model section", () => {
    const outcome = invalid("config.llm.temperature");
    assert.equal(outcome.kind === "invalid" && outcome.section, "model");
  });

  it("sends the transfer number and the call limits to Phone", () => {
    const transfer = invalid("config.conversation.transfer.phoneNumber");
    assert.equal(transfer.kind === "invalid" && transfer.section, "phone");
    const limit = invalid("config.conversation.maxDurationSec");
    assert.equal(limit.kind === "invalid" && limit.section, "phone");
  });

  it("sends the greeting to Basics and interruptions to Conversation", () => {
    const greeting = invalid("config.conversation.welcomeMessage");
    assert.equal(greeting.kind === "invalid" && greeting.section, "basics");
    const interruptions = invalid("config.conversation.interruptionWordCount");
    assert.equal(interruptions.kind === "invalid" && interruptions.section, "conversation");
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

describe("cards", () => {
  it("puts the greeting and the provider choices on their own cards", () => {
    assert.equal(cardForPath("config.conversation.welcomeMessage"), "greeting");
    assert.equal(cardForPath("config.llm.model"), "providers");
    assert.equal(cardForPath("config.synthesizer.provider"), "providers");
    assert.equal(cardForPath("config.llm.temperature"), "model");
    assert.equal(cardForPath("config.synthesizer.voiceId"), "voice");
  });

  it("lists the cards that changed once each, in page order", () => {
    assert.deepEqual(
      cardsForPaths([
        "config.conversation.transfer.destination",
        "systemPrompt",
        "config.conversation.welcomeMessage",
        "systemPrompt",
      ]),
      ["greeting", "prompt", "phone"],
    );
  });

  it("names a field the way a person would", () => {
    assert.equal(fieldLabel("config.conversation.transfer.destination"), "Transfer number");
    assert.equal(fieldLabel("config.conversation.hangupAfterSilenceSec"), "Hangup after silence sec");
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
