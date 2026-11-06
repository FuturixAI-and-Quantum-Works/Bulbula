import assert from "node:assert/strict";
import { test } from "node:test";
import { runnableAgentConfigSchema } from "@voxai/core";
import {
  buildSetupConfig,
  chooseSetupProviders,
  isIndic,
  type AgentSetupAnswers,
} from "./agent-setup";
import { AGENT_TEMPLATES, templateGreeting } from "./agent-templates";

/**
 * The setup flow's choices: providers from what is connected, preferring the best for
 * the language, and a configuration the save path accepts as it is.
 */

test("Indic languages are told apart from the rest", () => {
  assert.equal(isIndic("hi-IN"), true);
  assert.equal(isIndic("en-IN"), true);
  assert.equal(isIndic("ta-IN"), true);
  assert.equal(isIndic("en-US"), false);
});

test("a Hindi agent starts on Sarvam for speech when it is connected", () => {
  const chosen = chooseSetupProviders(["sarvam", "twilio", "vobiz", "exa"], "hi-IN");
  assert.deepEqual(chosen.stt, { provider: "sarvam", model: "saaras:v3-realtime" });
  assert.deepEqual(chosen.tts, { provider: "sarvam", model: "bulbul:v4-flash" });
  assert.deepEqual(chosen.llm, { provider: "sarvam", model: "sarvam-105b" });
  assert.deepEqual(chosen.telephony, ["twilio", "vobiz"]);
});

test("an English agent prefers the general providers, and a missing layer is null", () => {
  const chosen = chooseSetupProviders(["openai", "deepgram", "sarvam"], "en-US");
  assert.equal(chosen.stt?.provider, "deepgram");
  assert.equal(chosen.llm?.provider, "openai");
  // OpenAI and Sarvam both voice; ElevenLabs is not connected, so the next best is used.
  assert.notEqual(chosen.tts, null);
  assert.deepEqual(chooseSetupProviders([], "en-US").stt, null);
});

test("the answers build a configuration the save path accepts", () => {
  const template = AGENT_TEMPLATES[0];
  const answers: AgentSetupAnswers = {
    name: "Order support",
    language: "hi-IN",
    greeting: templateGreeting(template, "hi-IN", "female"),
    prompt: template.prompt,
    voice: { voiceId: "aarti_hi_customer", voiceName: "Aarti", voiceGender: "female" },
    telephonyProvider: "vobiz",
  };
  const chosen = chooseSetupProviders(["sarvam", "vobiz"], "hi-IN");
  assert.ok(chosen.stt !== null && chosen.llm !== null && chosen.tts !== null);
  const config = buildSetupConfig(answers, { stt: chosen.stt, llm: chosen.llm, tts: chosen.tts });

  const parsed = runnableAgentConfigSchema.safeParse(config);
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
  assert.equal(config.transcriber.language, "hi-IN");
  assert.equal(config.transcriber.endpointingMs, 500);
  assert.equal(config.conversation.welcomeMessage.includes("सकती"), true);
  assert.equal(config.telephonyProvider, "vobiz");
  assert.deepEqual(config.toolIds, []);
});

test("a male voice gets the masculine Hindi greeting", () => {
  const greeting = templateGreeting(AGENT_TEMPLATES[0], "hi-IN", "male");
  assert.equal(greeting.includes("सकता"), true);
  assert.equal(templateGreeting(AGENT_TEMPLATES[0], "en-US", "male").startsWith("Hello"), true);
});
