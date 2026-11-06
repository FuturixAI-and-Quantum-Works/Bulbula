import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseVoice,
  createProblems,
  firstProblem,
  followConnections,
  initialCreateState,
  mapServerErrors,
  pickTemplate,
  setGreeting,
  setLanguage,
  setName,
  setPrompt,
  setStack,
  toSetupInput,
  type ChosenVoice,
  type CreateState,
} from "./agent-create";
import { AGENT_TEMPLATES, templateGreeting } from "./agent-templates";
import type { StackSlots } from "./stack-presets";

/**
 * The create page's rules: what follows the template, the language, the voice and the
 * connected providers until the person takes it over, and what is checked before an agent
 * is created.
 */

const EVERYTHING = ["sarvam", "openai", "deepgram", "elevenlabs", "groq", "cartesia"];
const OPENAI_ONLY = ["openai"];

const SARVAM_STACK: StackSlots = {
  stt: { provider: "sarvam", model: "saaras:v3-realtime" },
  llm: { provider: "sarvam", model: "sarvam-105b" },
  tts: { provider: "sarvam", model: "bulbul:v4-flash" },
};

const OPENAI_STACK: StackSlots = {
  stt: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  llm: { provider: "openai", model: "gpt-4.1-mini" },
  tts: { provider: "openai", model: "gpt-4o-mini-tts" },
};

function voice(provider: string, id: string, gender: ChosenVoice["voiceGender"]): ChosenVoice {
  return {
    provider,
    model: provider === "sarvam" ? "bulbul:v4-flash" : "eleven_turbo_v2_5",
    voiceId: id,
    voiceName: id,
    voiceGender: gender,
  };
}

function templateNamed(id: string) {
  const template = AGENT_TEMPLATES.find((candidate) => candidate.id === id);
  assert.ok(template !== undefined);
  return template;
}

test("a new page starts on the first suggestion for the language, in the support template", () => {
  const hindi = initialCreateState(EVERYTHING);
  assert.equal(hindi.language, "hi-IN");
  assert.deepEqual(hindi.stack, SARVAM_STACK);
  assert.equal(hindi.name, "Customer support");
  assert.equal(hindi.greeting, templateGreeting(templateNamed("support"), "hi-IN", undefined));
  assert.equal(hindi.prompt, templateNamed("support").prompt);

  const english = initialCreateState(OPENAI_ONLY);
  assert.equal(english.language, "en-US");
  assert.deepEqual(english.stack, OPENAI_STACK);
});

test("nothing connected leaves the stack empty rather than inventing one", () => {
  const state = initialCreateState([]);
  assert.equal(state.stack.stt.provider, "");
  assert.equal(createProblems(state, []).stack, "Connect a provider to create the agent.");
});

test("changing the template rewrites the name, greeting and instructions", () => {
  const state = pickTemplate(initialCreateState(OPENAI_ONLY), "appointments");
  const template = templateNamed("appointments");
  assert.equal(state.name, template.defaultName);
  assert.equal(state.greeting, template.greeting.english);
  assert.equal(state.prompt, template.prompt);
});

test("a typed name survives a template change, and an unedited one follows it", () => {
  const typed = pickTemplate(setName(initialCreateState(OPENAI_ONLY), "Smile Dental"), "sales");
  assert.equal(typed.name, "Smile Dental");
  assert.equal(typed.prompt, templateNamed("sales").prompt);

  const followed = pickTemplate(initialCreateState(OPENAI_ONLY), "sales");
  assert.equal(followed.name, templateNamed("sales").defaultName);
});

test("an edited greeting and edited instructions are kept through every change", () => {
  let state = initialCreateState(EVERYTHING);
  state = setGreeting(state, "Namaste, Smile Dental.");
  state = setPrompt(state, "You are Priya.");
  state = pickTemplate(state, "sales");
  state = setLanguage(state, "en-US", EVERYTHING);
  state = chooseVoice(state, voice("sarvam", "karun", "male"), EVERYTHING);
  assert.equal(state.greeting, "Namaste, Smile Dental.");
  assert.equal(state.prompt, "You are Priya.");
});

test("an unedited greeting follows the language", () => {
  const hindi = initialCreateState(EVERYTHING);
  const english = setLanguage(hindi, "en-US", EVERYTHING);
  assert.equal(english.greeting, templateNamed("support").greeting.english);
  assert.equal(setLanguage(english, "hi-IN", EVERYTHING).greeting, hindi.greeting);
});

test("an unedited Hindi greeting follows the voice's gender", () => {
  const base = initialCreateState(EVERYTHING);
  const male = chooseVoice(base, voice("sarvam", "karun", "male"), EVERYTHING);
  assert.equal(male.greeting.includes("सकता"), true);
  const female = chooseVoice(male, voice("sarvam", "anushka", "female"), EVERYTHING);
  assert.equal(female.greeting.includes("सकती"), true);
});

test("the stack follows the best suggestion when the language changes, until it is touched", () => {
  const hindi = initialCreateState(EVERYTHING);
  const english = setLanguage(hindi, "en-US", EVERYTHING);
  assert.equal(english.stack.stt.provider, "openai");
  assert.equal(english.stackTouched, false);

  const touched = setStack(hindi, OPENAI_STACK, EVERYTHING);
  assert.equal(touched.stackTouched, true);
  const stays = setLanguage(touched, "en-US", EVERYTHING);
  assert.deepEqual(stays.stack, OPENAI_STACK);
});

test("changing the speaking provider clears the voice and changing only its model keeps it", () => {
  const chosen = chooseVoice(
    initialCreateState(EVERYTHING),
    voice("sarvam", "anushka", "female"),
    EVERYTHING,
  );
  const sameProvider = setStack(
    chosen,
    { ...chosen.stack, tts: { provider: "sarvam", model: "bulbul:v3" } },
    EVERYTHING,
  );
  assert.equal(sameProvider.voice.voiceId, "anushka");

  const otherProvider = setStack(chosen, OPENAI_STACK, EVERYTHING);
  assert.equal(otherProvider.voice.voiceId, "");
  assert.equal(otherProvider.stackTouched, true);
});

test("a voice from another provider moves the Speaks slot and counts as choosing the stack", () => {
  const state = chooseVoice(
    initialCreateState(EVERYTHING),
    voice("elevenlabs", "el-rachel", "female"),
    EVERYTHING,
  );
  assert.deepEqual(state.stack.tts, { provider: "elevenlabs", model: "eleven_turbo_v2_5" });
  assert.equal(state.stack.stt.provider, "sarvam");
  assert.equal(state.voice.voiceId, "el-rachel");
  assert.equal(state.stackTouched, true);
});

test("a voice from the provider already speaking leaves the stack untouched", () => {
  const state = chooseVoice(
    initialCreateState(EVERYTHING),
    voice("sarvam", "anushka", "female"),
    EVERYTHING,
  );
  assert.equal(state.stackTouched, false);
});

test("connecting the first provider fills the stack in and keeps it following suggestions", () => {
  const empty = initialCreateState([]);
  const filled = setStack(empty, OPENAI_STACK, []);
  assert.equal(filled.stackTouched, false);
  const refreshed = followConnections(filled, OPENAI_ONLY);
  assert.deepEqual(refreshed.stack, OPENAI_STACK);
  assert.equal(refreshed.stackTouched, false);
});

test("new connections re-pick an untouched stack and leave a touched one alone", () => {
  const before = setLanguage(initialCreateState(OPENAI_ONLY), "hi-IN", OPENAI_ONLY);
  assert.deepEqual(before.stack, OPENAI_STACK);
  const after = followConnections(before, EVERYTHING);
  assert.equal(after.stack.stt.provider, "sarvam");

  const touched = setStack(before, { ...OPENAI_STACK, llm: SARVAM_STACK.llm }, OPENAI_ONLY);
  assert.equal(followConnections(touched, EVERYTHING).stack.stt.provider, "openai");
});

test("a re-picked stack clears a voice that belonged to the old speaking provider", () => {
  const hindi = setLanguage(initialCreateState(OPENAI_ONLY), "hi-IN", OPENAI_ONLY);
  const state = chooseVoice(
    hindi,
    { ...voice("openai", "alloy", "neutral"), model: "gpt-4o-mini-tts" },
    OPENAI_ONLY,
  );
  assert.equal(state.voice.voiceId, "alloy");
  assert.equal(followConnections(state, EVERYTHING).voice.voiceId, "");
});

test("an empty name, voice, greeting or instructions is reported, in the page's order", () => {
  let state: CreateState = initialCreateState(EVERYTHING);
  state = setName(setGreeting(setPrompt(state, " "), ""), "  ");
  const problems = createProblems(state, EVERYTHING);
  assert.deepEqual(Object.keys(problems.fields).toSorted(), [
    "greeting",
    "name",
    "prompt",
    "voice",
  ]);
  assert.equal(problems.stack, null);
  assert.equal(firstProblem(problems), "Give the agent a name.");
});

test("a stack on a provider that is not connected blocks creating, whichever layer", () => {
  const state = setStack(initialCreateState(EVERYTHING), SARVAM_STACK, EVERYTHING);
  assert.equal(createProblems(state, EVERYTHING).stack, null);
  assert.equal(
    createProblems(state, ["openai"]).stack,
    "Choose a connected provider for speech to text, a language model and text to speech.",
  );
  assert.equal(
    createProblems(state, ["deepgram"]).stack,
    "Connect a provider for a language model.",
  );
  assert.equal(createProblems(state, ["sarvam"]).stack, null);
});

test("a complete page is ready, and is sent to the action with only what it takes", () => {
  const state = chooseVoice(
    initialCreateState(EVERYTHING),
    voice("sarvam", "anushka", "female"),
    EVERYTHING,
  );
  assert.equal(firstProblem(createProblems(state, EVERYTHING)), null);
  const input = toSetupInput(state);
  assert.deepEqual(input.voice, {
    voiceId: "anushka",
    voiceName: "anushka",
    voiceGender: "female",
  });
  assert.deepEqual(input.stack, SARVAM_STACK);
  assert.equal(input.language, "hi-IN");

  const noGender = toSetupInput(
    chooseVoice(state, { ...voice("sarvam", "x", undefined), voiceName: undefined }, EVERYTHING),
  );
  assert.deepEqual(noGender.voice, { voiceId: "x", voiceName: null });
});

test("the server's errors land on the fields the page shows", () => {
  const mapped = mapServerErrors({
    name: "Another agent in this workspace already has this name.",
    "voice.voiceId": "Choose a voice.",
    "synthesizer.voiceId": "A voice is required.",
  });
  assert.equal(mapped.fields.name, "Another agent in this workspace already has this name.");
  assert.equal(mapped.fields.voice, "Choose a voice.");
  assert.equal(mapped.unmapped, false);
  assert.equal(mapServerErrors({ "transcriber.provider": "Not connected." }).unmapped, true);
});
