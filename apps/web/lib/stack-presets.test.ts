import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAgentConfig, findProvider, isRunnable, type AgentConfig } from "@voxai/core";
import {
  applyStack,
  STACK_PRESETS,
  stackOf,
  suggestedStacks,
  type StackSlots,
} from "./stack-presets";

/**
 * Which stacks a workspace is offered, from the providers it has connected.
 */

const ids = (connected: readonly string[], language?: string): string[] =>
  suggestedStacks(connected, language).map((preset) => preset.id);

test("every preset names runnable providers and models the registry lists", () => {
  const layers: readonly (keyof StackSlots)[] = ["stt", "llm", "tts"];
  for (const preset of STACK_PRESETS) {
    for (const layer of layers) {
      const slot = preset.slots[layer];
      assert.equal(isRunnable(layer, slot.provider), true, `${preset.id} ${layer} is runnable`);
      const provider = findProvider(layer, slot.provider);
      const models = provider !== undefined && "models" in provider ? provider.models : [];
      assert.ok(
        models.some((model) => model === slot.model),
        `${preset.id} ${layer} model ${slot.model} is in the registry`,
      );
    }
  }
});

test("nothing is suggested when nothing is connected", () => {
  assert.deepEqual(ids([]), []);
});

test("a workspace with only OpenAI is offered OpenAI end to end", () => {
  assert.deepEqual(ids(["openai"]), ["openai-end-to-end"]);
});

test("a preset is offered only when all three of its providers are connected", () => {
  assert.deepEqual(ids(["deepgram", "openai"]), ["openai-end-to-end", "from-your-connections"]);
  assert.deepEqual(ids(["deepgram", "openai", "elevenlabs"]), [
    "openai-end-to-end",
    "deepgram-openai-elevenlabs",
  ]);
});

test("a mix no preset covers still gets one assembled suggestion", () => {
  const stacks = suggestedStacks(["assembly", "anthropic", "cartesia"]);
  assert.equal(stacks.length, 1);
  assert.equal(stacks[0]?.id, "from-your-connections");
  assert.equal(stacks[0]?.slots.stt.provider, "assembly");
  assert.equal(stacks[0]?.slots.llm.provider, "anthropic");
  assert.equal(stacks[0]?.slots.tts.provider, "cartesia");
});

test("no suggestion is made while a layer cannot be served", () => {
  assert.deepEqual(ids(["deepgram"]), []);
  assert.deepEqual(ids(["anthropic"]), []);
});

test("the assembled suggestion is dropped when it repeats a preset", () => {
  assert.deepEqual(ids(["deepgram", "groq", "cartesia"]), ["deepgram-groq-cartesia"]);
});

test("Indian-language presets lead for a Hindi agent and follow for an English one", () => {
  const connected = ["sarvam", "openai", "deepgram", "elevenlabs"];
  assert.deepEqual(ids(connected, "hi-IN").slice(0, 3), [
    "sarvam-end-to-end",
    "sarvam-openai",
    "openai-end-to-end",
  ]);
  assert.deepEqual(ids(connected, "en-US").slice(0, 2), [
    "openai-end-to-end",
    "deepgram-openai-elevenlabs",
  ]);
  assert.ok(ids(connected, "en-US").includes("sarvam-openai"));
});

test("Sarvam end to end appears once Sarvam is the only connection", () => {
  assert.deepEqual(ids(["sarvam"], "hi-IN"), ["sarvam-end-to-end"]);
});

const withVoice: AgentConfig = {
  ...defaultAgentConfig,
  synthesizer: {
    ...defaultAgentConfig.synthesizer,
    voiceId: "rachel",
    voiceName: "Rachel",
    voiceGender: "female",
  },
};

test("changing only the model keeps the chosen voice", () => {
  const slots = stackOf(withVoice);
  const next = applyStack(withVoice, { ...slots, llm: { provider: "openai", model: "gpt-4.1" } });
  assert.equal(next.llm.model, "gpt-4.1");
  assert.equal(next.synthesizer.voiceId, "rachel");
  assert.equal(next.synthesizer.voiceGender, "female");
});

test("changing the voice provider clears the voice and keeps the voice tuning", () => {
  const tuned: AgentConfig = {
    ...withVoice,
    synthesizer: { ...withVoice.synthesizer, speed: 1.2 },
  };
  const next = applyStack(tuned, {
    ...stackOf(tuned),
    tts: { provider: "cartesia", model: "sonic-3" },
  });
  assert.equal(next.synthesizer.provider, "cartesia");
  assert.equal(next.synthesizer.voiceId, "");
  assert.equal(next.synthesizer.voiceName, undefined);
  assert.equal(next.synthesizer.voiceGender, undefined);
  assert.equal(next.synthesizer.speed, 1.2);
});

test("moving to Sarvam speech lengthens the pause unless it was edited", () => {
  const sarvam = {
    ...stackOf(defaultAgentConfig),
    stt: { provider: "sarvam", model: "saaras:v3-realtime" },
  };
  assert.equal(applyStack(defaultAgentConfig, sarvam).transcriber.endpointingMs, 500);
  const edited: AgentConfig = {
    ...defaultAgentConfig,
    transcriber: { ...defaultAgentConfig.transcriber, endpointingMs: 900 },
  };
  assert.equal(applyStack(edited, sarvam).transcriber.endpointingMs, 900);
});
