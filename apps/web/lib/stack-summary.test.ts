import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeStack } from "./stack-summary";
import type { StackSlots } from "./stack-presets";

/**
 * The one line that stands for the stack on the create page and the agent's page.
 */

const OPENAI_STACK: StackSlots = {
  stt: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  llm: { provider: "openai", model: "gpt-4.1-mini" },
  tts: { provider: "openai", model: "gpt-4o-mini-tts" },
};

test("one provider for every layer is named once", () => {
  const summary = summarizeStack(OPENAI_STACK, ["openai"]);
  assert.equal(summary.line, "OpenAI for listening, thinking and speaking");
  assert.equal(summary.problem, null);
});

test("a mixed stack names each layer's provider", () => {
  const stack: StackSlots = {
    ...OPENAI_STACK,
    stt: { provider: "deepgram", model: "nova-3" },
    tts: { provider: "elevenlabs", model: "eleven_turbo_v2_5" },
  };
  const summary = summarizeStack(stack, ["openai", "deepgram", "elevenlabs"]);
  assert.equal(
    summary.line,
    "Hears with Deepgram · Thinks with OpenAI · Speaks with ElevenLabs",
  );
  assert.equal(summary.problem, null);
});

test("a provider without a key is the problem", () => {
  const summary = summarizeStack(OPENAI_STACK, []);
  assert.equal(summary.problem, "OpenAI is not connected.");
});

test("an empty layer asks for a provider", () => {
  const stack: StackSlots = { ...OPENAI_STACK, llm: { provider: "", model: "" } };
  const summary = summarizeStack(stack, ["openai"]);
  assert.equal(summary.line, "Hears with OpenAI · Thinks with nothing yet · Speaks with OpenAI");
  assert.equal(summary.problem, "Choose a language model provider.");
});
