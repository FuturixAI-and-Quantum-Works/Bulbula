import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  agentConfigSchema,
  calendarConfigSchema,
  callGuardrailsSchema,
  conversationConfigSchema,
  defaultAgentConfig,
  llmConfigSchema,
  synthesizerConfigSchema,
  transcriberConfigSchema,
} from "@voxai/core";
import {
  cardForPath,
  cardsForPaths,
  fieldLabel,
  interpretSaveResult,
  isAdvancedPath,
  sectionForPath,
  standingErrors,
  versionAdoption,
  type AgentDraft,
  type SaveFailure,
} from "../components/agent-builder/draft";

/** The agent builder's save and error decisions, without rendering the builder. */

/** Every setting the config schema defines, as a dotted path from the draft's root. */
function configPaths(): string[] {
  const nested = {
    transcriber: transcriberConfigSchema,
    llm: llmConfigSchema,
    synthesizer: synthesizerConfigSchema,
    conversation: conversationConfigSchema,
    guardrails: callGuardrailsSchema,
    calendar: calendarConfigSchema,
  };
  const nestedPaths = Object.entries(nested).flatMap(([section, schema]) =>
    schema.keyof().options.map((key) => `config.${section}.${key}`),
  );
  const flatPaths = agentConfigSchema
    .keyof()
    .options.filter((key) => !(key in nested))
    .map((key) => `config.${key}`);
  return [...nestedPaths, ...flatPaths];
}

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

describe("sectionForPath", () => {
  it("sends a prompt-suffix error to the Prompt section", () => {
    assert.equal(sectionForPath("config.llm.systemPromptSuffix"), "prompt");
  });

  it("sends a provider's model choice to Voice, where the providers are chosen", () => {
    assert.equal(sectionForPath("config.llm.model"), "voice");
  });

  it("sends the model's own tuning to the Model section", () => {
    assert.equal(sectionForPath("config.llm.temperature"), "model");
  });

  it("sends the transfer number and the call limits to Phone", () => {
    assert.equal(sectionForPath("config.conversation.transfer.phoneNumber"), "phone");
    assert.equal(sectionForPath("config.conversation.maxDurationSec"), "phone");
  });

  it("sends the greeting to Basics and interruptions to Conversation", () => {
    assert.equal(sectionForPath("config.conversation.welcomeMessage"), "basics");
    assert.equal(sectionForPath("config.conversation.welcomeMessageDelayMs"), "conversation");
    assert.equal(sectionForPath("config.conversation.interruptionWordCount"), "conversation");
  });

  it("places every setting the builder can save on a section", () => {
    // Settings with a language or a field below them are saved at a longer path.
    const below = ["config.conversation.farewellMessage.en-US", "config.calendar.schedule.days"];
    const paths = [...configPaths(), ...below, "name", "description", "systemPrompt"];
    assert.deepEqual(
      paths.filter((path) => sectionForPath(path) === undefined),
      [],
    );
  });
});

describe("isAdvancedPath", () => {
  it("shows advanced settings for tuning and keeps the always-visible fields out", () => {
    assert.equal(isAdvancedPath("config.llm.temperature"), true);
    assert.equal(isAdvancedPath("config.transcriber.endpointingMs"), true);
    assert.equal(isAdvancedPath("config.conversation.maxDurationSec"), true);
    assert.equal(isAdvancedPath("config.conversation.welcomeMessageDelayMs"), true);
    assert.equal(isAdvancedPath("config.llm.model"), false);
    assert.equal(isAdvancedPath("config.synthesizer.speed"), false);
    assert.equal(isAdvancedPath("config.conversation.welcomeMessage"), false);
    assert.equal(isAdvancedPath("config.conversation.recordCalls"), false);
    assert.equal(isAdvancedPath("config.conversation.transfer.destination"), false);
  });
});

describe("interpretSaveResult", () => {
  it("keeps the refused fields and the draft they were refused for", () => {
    const outcome = interpretSaveResult(
      { status: "invalid", message: "Check it.", fieldErrors: { name: "Taken." } },
      draft,
    );
    assert.deepEqual(outcome, {
      kind: "invalid",
      failure: { draft, message: "Check it.", fieldErrors: { name: "Taken." } },
    });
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
