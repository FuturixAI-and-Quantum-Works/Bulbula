import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAgentConfig, type AgentConfig } from "@voxai/core";
import {
  ADVANCED_SECTION_IDS,
  ADVANCED_SECTIONS,
  changedCount,
  filterAdvancedSections,
  findSetting,
  resetAllAdvanced,
  resetSection,
  sectionById,
  sectionForPath,
  sectionHasError,
  totalChangedCount,
  type AdvancedSectionId,
} from "./advanced-settings";
import { buildSetupConfig } from "./agent-setup";

/**
 * The Advanced settings sheet's table: what counts as changed, what a search finds, and
 * what a reset puts back.
 */

function section(id: AdvancedSectionId) {
  const found = ADVANCED_SECTIONS.find((candidate) => candidate.id === id);
  assert.ok(found !== undefined, `section ${id} exists`);
  return found;
}

function counts(config: AgentConfig): Record<string, number> {
  return Object.fromEntries(
    ADVANCED_SECTIONS.map((entry) => [entry.id, changedCount(entry, config)]),
  );
}

test("a fresh agent has nothing changed in any section", () => {
  assert.equal(totalChangedCount(defaultAgentConfig), 0);
});

test("an edit is counted in the section that holds it, once per setting", () => {
  const config: AgentConfig = {
    ...defaultAgentConfig,
    llm: { ...defaultAgentConfig.llm, temperature: 0.9, maxTokens: 400 },
    conversation: { ...defaultAgentConfig.conversation, maxDurationSec: 600 },
  };
  assert.deepEqual(counts(config), {
    listening: 0,
    replies: 2,
    "voice-tuning": 0,
    "turn-taking": 0,
    "call-limits": 1,
    "phone-behaviour": 0,
  });
});

test("an optional setting that is switched on counts, and one set back to unset does not", () => {
  const withThreshold: AgentConfig = {
    ...defaultAgentConfig,
    transcriber: { ...defaultAgentConfig.transcriber, endOfTurnThreshold: 0.7 },
  };
  assert.equal(changedCount(section("listening"), withThreshold), 1);
  const { endOfTurnThreshold: _unset, ...transcriber } = withThreshold.transcriber;
  assert.equal(changedCount(section("listening"), { ...withThreshold, transcriber }), 0);
});

test("turning calling hours on is one change in Phone behaviour", () => {
  const config: AgentConfig = {
    ...defaultAgentConfig,
    guardrails: { enabled: true, callStartHour: 10, callEndHour: 18, fallbackTimezone: "UTC" },
  };
  assert.equal(changedCount(section("phone-behaviour"), config), 1);
});

test("a calling window that is switched off again is not a change, though its hours are kept", () => {
  const off: AgentConfig = {
    ...defaultAgentConfig,
    guardrails: { enabled: false, callStartHour: 10, callEndHour: 18, fallbackTimezone: "UTC" },
  };
  assert.equal(changedCount(section("phone-behaviour"), off), 0);
});

test("a Hindi agent made by setup does not start with changed settings", () => {
  const config = buildSetupConfig(
    {
      name: "Asha",
      language: "hi-IN",
      secondLanguage: null,
      greeting: "Namaste",
      prompt: "Help callers.",
      voice: { voiceId: "anushka", voiceName: "Anushka", voiceGender: "female" },
      transfer: null,
      calendar: null,
      webSearch: false,
      mcpServerIds: [],
      mcpToolChoices: [],
      toolIds: [],
      knowledgeBaseIds: [],
      telephonyProvider: "web",
    },
    {
      stt: { provider: "sarvam", model: "saaras:v3-realtime" },
      llm: { provider: "sarvam", model: "sarvam-105b" },
      tts: { provider: "sarvam", model: "bulbul:v4-flash" },
    },
  );
  assert.equal(totalChangedCount(config), 0);
});

test("resetting one section leaves the others as they were", () => {
  const edited: AgentConfig = {
    ...defaultAgentConfig,
    llm: { ...defaultAgentConfig.llm, temperature: 0.9 },
    synthesizer: { ...defaultAgentConfig.synthesizer, speed: 1.3 },
  };
  const reset = resetSection(edited, section("replies"));
  assert.equal(reset.llm.temperature, defaultAgentConfig.llm.temperature);
  assert.equal(reset.synthesizer.speed, 1.3);
});

test("resetting everything returns an edited agent to a fresh one, keeping its provider choices", () => {
  const edited: AgentConfig = {
    ...defaultAgentConfig,
    transcriber: { ...defaultAgentConfig.transcriber, endOfTurnThreshold: 0.7, endpointingMs: 900 },
    llm: { ...defaultAgentConfig.llm, model: "gpt-4.1", topP: 0.5 },
    conversation: {
      ...defaultAgentConfig.conversation,
      welcomeMessage: "Hello",
      recordCalls: false,
    },
    guardrails: { enabled: true, callStartHour: 8, callEndHour: 20, fallbackTimezone: "UTC" },
  };
  const reset = resetAllAdvanced(edited);
  assert.equal(totalChangedCount(reset), 0);
  assert.equal("endOfTurnThreshold" in reset.transcriber, false);
  assert.equal("guardrails" in reset, false);
  assert.equal(reset.llm.model, "gpt-4.1");
  assert.equal(reset.conversation.welcomeMessage, "Hello");
});

test("an empty search shows every section whole", () => {
  const matches = filterAdvancedSections("  ");
  assert.equal(matches.length, ADVANCED_SECTIONS.length);
  for (const match of matches) assert.equal(match.settings.length, match.section.settings.length);
});

test("a search finds a setting by its label or a keyword, across sections", () => {
  const byKeyword = filterAdvancedSections("temperature");
  assert.deepEqual(
    byKeyword.map((match) => match.section.id),
    ["replies"],
  );
  assert.deepEqual(
    byKeyword[0]?.settings.map((setting) => setting.path),
    ["config.llm.temperature"],
  );

  const byLabel = filterAdvancedSections("silence");
  assert.deepEqual(
    byLabel.map((match) => match.section.id),
    ["listening", "call-limits"],
  );
});

test("every word typed must match, so a longer search narrows", () => {
  const paths = filterAdvancedSections("voicemail words").flatMap((match) =>
    match.settings.map((setting) => setting.path),
  );
  assert.deepEqual(paths, ["config.conversation.voicemailMinWords"]);
});

test("a search that names a section shows all of it, and a miss shows nothing", () => {
  const [match] = filterAdvancedSections("turn taking");
  assert.equal(match?.section.id, "turn-taking");
  assert.equal(match?.settings.length, section("turn-taking").settings.length);
  assert.deepEqual(filterAdvancedSections("zzzz"), []);
});

test("a word only a section's summary uses finds that section's matching settings, not the whole section", () => {
  const [match] = filterAdvancedSections("voicemail");
  assert.equal(match?.section.id, "phone-behaviour");
  assert.deepEqual(
    match?.settings.map((setting) => setting.path),
    [
      "config.conversation.voicemailDetection",
      "config.conversation.voicemailDetectionWindowSec",
      "config.conversation.voicemailCheckIntervalSec",
      "config.conversation.voicemailMinWords",
    ],
  );
});

test("a field error opens the section that holds the field", () => {
  assert.equal(sectionForPath("config.transcriber.endpointingMs"), "listening");
  assert.equal(sectionForPath("config.guardrails.callStartHour"), "phone-behaviour");
  assert.equal(sectionForPath("config.conversation.welcomeMessage"), undefined);
  assert.equal(sectionForPath("config.llm.provider"), undefined);
});

test("a refused field opens its section, including a field inside a setting", () => {
  const errors = new Map([
    ["config.guardrails.callEndHour", "Choose an hour."],
    ["config.llm.temperature", "Use a number from 0 to 2."],
  ]);
  const errorFor = (path: string) => errors.get(path);
  const hasError = (id: AdvancedSectionId) => sectionHasError(section(id), errorFor);
  assert.equal(hasError("phone-behaviour"), true);
  assert.equal(hasError("replies"), true);
  assert.equal(hasError("listening"), false);
});

test("a setting is found by its path, and a path it does not list is not", () => {
  assert.equal(findSetting("config.llm.temperature")?.label, "Variation (temperature)");
  assert.equal(findSetting("config.llm.provider"), undefined);
});

test("every section id has a section in the table, in the order the sheet shows them", () => {
  assert.deepEqual(
    ADVANCED_SECTION_IDS.map((id) => sectionById(id).id),
    ADVANCED_SECTIONS.map((entry) => entry.id),
  );
});

test("no setting is listed in two sections", () => {
  const paths = ADVANCED_SECTIONS.flatMap((entry) => entry.settings.map((setting) => setting.path));
  assert.equal(new Set(paths).size, paths.length);
});
