import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  agentConfigSchema,
  calendarConfigSchema,
  callGuardrailsSchema,
  conversationConfigSchema,
  llmConfigSchema,
  synthesizerConfigSchema,
  transcriberConfigSchema,
} from "@voxai/core";
import {
  cardsWithPaths,
  placeForPath,
  placeLabels,
} from "../components/agent-builder/editor-places";

/** Which card, or which section of the Advanced settings sheet, holds a setting. */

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

describe("placeForPath", () => {
  it("puts the words, the name and the languages on What it says", () => {
    for (const path of [
      "name",
      "description",
      "systemPrompt",
      "config.primaryLanguage",
      "config.additionalLanguages",
      "config.conversation.welcomeMessage",
    ]) {
      assert.deepEqual(placeForPath(path), { kind: "card", card: "says" }, path);
    }
  });

  it("puts each service's provider and model, and the voice, on Voice and models", () => {
    for (const path of [
      "config.transcriber.provider",
      "config.llm.model",
      "config.synthesizer.provider",
      "config.synthesizer.voiceId",
      "config.synthesizer.voiceGender",
    ]) {
      assert.deepEqual(placeForPath(path), { kind: "card", card: "voice" }, path);
    }
  });

  it("puts what the agent can do on Abilities, including a field below a switch", () => {
    for (const path of [
      "config.conversation.transfer.destination",
      "config.toolIds",
      "config.knowledgeBaseIds",
      "config.webSearch",
      "config.mcpServerIds",
      "config.mcpToolChoices",
      "config.calendar.eventTypeId",
      "config.calendar.schedule.days",
    ]) {
      assert.deepEqual(placeForPath(path), { kind: "card", card: "abilities" }, path);
    }
  });

  it("puts the carrier on Phone", () => {
    assert.deepEqual(placeForPath("config.telephonyProvider"), { kind: "card", card: "phone" });
  });

  it("sends tuning to its Advanced settings section, not a card", () => {
    assert.equal(placeForPath("config.llm.temperature")?.kind, "advanced");
    assert.equal(placeForPath("config.transcriber.endpointingMs")?.kind, "advanced");
    assert.equal(placeForPath("config.conversation.maxDurationSec")?.kind, "advanced");
  });

  it("matches whole path segments, so the greeting does not claim its own delay", () => {
    assert.equal(placeForPath("config.conversation.welcomeMessage")?.kind, "card");
    assert.equal(placeForPath("config.conversation.welcomeMessageDelayMs")?.kind, "advanced");
  });

  /**
   * Settings the schema carries that no screen ever offered a control for: they hold the
   * defaults, and the registry says so by not listing them. Written out, so a new setting
   * that is forgotten fails this test instead of vanishing from the editor.
   */
  const NEVER_HAD_A_CONTROL = new Set([
    "config.transcriber.encoding",
    "config.transcriber.sampleRate",
    "config.llm.topK",
    "config.llm.verbosity",
    "config.synthesizer.styleExaggeration",
    "config.conversation.ambientNoiseTrack",
  ]);

  it("places every setting the editor can save, bar those it never had a control for", () => {
    // Settings with a language or a field below them are saved at a longer path.
    const below = ["config.conversation.farewellMessage.en-US", "config.calendar.schedule.days"];
    const paths = [...configPaths(), ...below, "name", "description", "systemPrompt"];
    const unplaced = paths.filter(
      (path) => placeForPath(path) === undefined && !NEVER_HAD_A_CONTROL.has(path),
    );
    assert.deepEqual(unplaced, []);
  });
});

describe("placeLabels", () => {
  it("lists each card once in page order, then Advanced settings once", () => {
    assert.deepEqual(
      placeLabels([
        "config.llm.temperature",
        "config.telephonyProvider",
        "systemPrompt",
        "config.conversation.maxDurationSec",
        "name",
        "config.toolIds",
      ]),
      ["What it says", "Abilities", "Phone", "Advanced settings"],
    );
  });

  it("is empty when nothing changed", () => {
    assert.deepEqual(placeLabels([]), []);
  });
});

describe("cardsWithPaths", () => {
  it("marks only the cards, never the sheet", () => {
    assert.deepEqual(
      [...cardsWithPaths(["config.llm.temperature", "config.synthesizer.voiceId"])],
      ["voice"],
    );
  });
});
