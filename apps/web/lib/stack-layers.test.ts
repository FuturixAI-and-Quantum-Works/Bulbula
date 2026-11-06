import assert from "node:assert/strict";
import { test } from "node:test";
import { findProvider } from "@voxai/core";
import {
  connectChoices,
  connectTarget,
  isSameStack,
  layersConnectedBy,
  pickerView,
  providerLabel,
  slotStatus,
  stackAfterConnecting,
  unservedLayers,
} from "./stack-layers";
import type { StackSlots } from "./stack-presets";

/**
 * Which layers the connections can serve, and what a layer's picker shows for them.
 */

const OPENAI_STACK: StackSlots = {
  stt: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  llm: { provider: "openai", model: "gpt-4.1-mini" },
  tts: { provider: "openai", model: "gpt-4o-mini-tts" },
};

const names = (view: readonly { readonly name: string }[]): string[] =>
  view.map((provider) => provider.name);

test("with nothing connected, every layer is unserved", () => {
  assert.deepEqual(unservedLayers([]), ["stt", "llm", "tts"]);
});

test("OpenAI alone serves all three layers", () => {
  assert.deepEqual(unservedLayers(["openai"]), []);
});

test("Deepgram alone leaves the language model unserved", () => {
  assert.deepEqual(unservedLayers(["deepgram"]), ["llm"]);
});

test("Anthropic alone serves thinking and nothing else", () => {
  assert.deepEqual(unservedLayers(["anthropic"]), ["stt", "tts"]);
});

test("a provider Bulbula cannot run yet, or one it does not list, serves nothing", () => {
  assert.deepEqual(unservedLayers(["polly", "gladia", "not-a-provider"]), ["stt", "llm", "tts"]);
});

test("a telephony carrier does not serve a layer", () => {
  assert.deepEqual(unservedLayers(["twilio", "exa"]), ["stt", "llm", "tts"]);
});

test("one key serves the layers whose credential fields are the same", () => {
  assert.deepEqual(layersConnectedBy("openai", "llm"), ["stt", "llm", "tts"]);
  assert.deepEqual(layersConnectedBy("deepgram", "stt"), ["stt", "tts"]);
  assert.deepEqual(layersConnectedBy("anthropic", "llm"), ["llm"]);
  assert.deepEqual(layersConnectedBy("polly", "tts"), []);
});

test("a provider whose layers ask for different keys is not one key for all of them", () => {
  assert.deepEqual(layersConnectedBy("google", "llm"), ["llm"]);
  assert.deepEqual(layersConnectedBy("google", "stt"), ["stt"]);
});

test("the connect list leads with the providers that serve the most layers", () => {
  const choices = connectChoices([], null);
  assert.deepEqual(
    choices.slice(0, 2).map((choice) => choice.providerId),
    ["openai", "sarvam"],
  );
  assert.deepEqual(choices[0]?.serves, ["stt", "llm", "tts"]);
});

test("the connect list leaves out what is connected and what cannot run", () => {
  const ids = new Set(connectChoices(["openai"], null).map((choice) => choice.providerId));
  assert.ok(!ids.has("openai"));
  assert.ok(!ids.has("gladia"));
  assert.ok(!ids.has("polly"));
  assert.ok(ids.has("anthropic"));
});

test("a provider appears once for a key it shares across layers", () => {
  const openai = connectChoices([], null).filter((choice) => choice.providerId === "openai");
  assert.equal(openai.length, 1);
});

test("a provider whose layers ask for different keys appears once per key", () => {
  const google = connectChoices([], null).filter((choice) => choice.providerId === "google");
  assert.deepEqual(google.map((choice) => choice.kind).toSorted(), ["llm", "stt", "tts"]);
});

test("narrowing the connect list to a layer keeps only providers that serve it", () => {
  const choices = connectChoices(["openai"], "llm");
  const ids = new Set(choices.map((choice) => choice.providerId));
  assert.ok(ids.has("anthropic"));
  assert.ok(!ids.has("deepgram"));
  assert.ok(choices.every((choice) => choice.kind === "llm"));
});

test("connecting asks for the fields of the layer the person came from", () => {
  assert.equal(connectTarget("deepgram", "tts")?.provider.name, "Deepgram Aura");
  assert.equal(connectTarget("deepgram", null)?.kind, "stt");
  assert.equal(connectTarget("deepgram", "llm")?.kind, "stt");
  assert.equal(connectTarget("gladia", null), null);
  assert.equal(connectTarget("not-a-provider", "llm"), null);
});

test("connecting the first provider fills every layer left on one that is not connected", () => {
  const before: StackSlots = {
    stt: { provider: "deepgram", model: "nova-3" },
    llm: { provider: "openai", model: "gpt-4.1" },
    tts: { provider: "elevenlabs", model: "eleven_turbo_v2_5" },
  };
  const after = stackAfterConnecting(before, ["openai"], "en-US", {
    providerId: "openai",
    kind: null,
  });
  assert.equal(after.stt.provider, "openai");
  assert.equal(after.tts.provider, "openai");
  assert.deepEqual(after.llm, { provider: "openai", model: "gpt-4.1" });
});

test("connecting from a layer moves that layer to the new provider and leaves the others", () => {
  const after = stackAfterConnecting(OPENAI_STACK, ["openai", "anthropic"], "en-US", {
    providerId: "anthropic",
    kind: "llm",
  });
  assert.equal(after.llm.provider, "anthropic");
  assert.deepEqual(after.stt, OPENAI_STACK.stt);
  assert.deepEqual(after.tts, OPENAI_STACK.tts);
});

test("connecting a provider that cannot serve the layer leaves that layer as it was", () => {
  const after = stackAfterConnecting(OPENAI_STACK, ["openai", "deepgram"], "en-US", {
    providerId: "deepgram",
    kind: "llm",
  });
  assert.deepEqual(after, OPENAI_STACK);
});

test("a layer with nothing connected to fill it keeps what it had", () => {
  const before: StackSlots = {
    stt: { provider: "deepgram", model: "nova-3" },
    llm: { provider: "openai", model: "gpt-4.1" },
    tts: { provider: "elevenlabs", model: "eleven_turbo_v2_5" },
  };
  const after = stackAfterConnecting(before, ["deepgram"], "en-US", {
    providerId: "deepgram",
    kind: null,
  });
  assert.deepEqual(after.llm, before.llm);
  assert.deepEqual(after.stt, before.stt);
  assert.equal(after.tts.provider, "deepgram");
});

test("two stacks match only when every provider and model match", () => {
  assert.equal(isSameStack(OPENAI_STACK, { ...OPENAI_STACK }), true);
  assert.equal(
    isSameStack(OPENAI_STACK, {
      ...OPENAI_STACK,
      llm: { provider: "openai", model: "gpt-4.1" },
    }),
    false,
  );
});

test("a layer's status says whether its provider is connected, missing, or gone", () => {
  const choice = { provider: "deepgram", model: "nova-3" };
  assert.equal(slotStatus("stt", choice, ["deepgram"]), "connected");
  assert.equal(slotStatus("stt", choice, ["openai"]), "not-connected");
  assert.equal(
    slotStatus("stt", { provider: "gladia", model: "solaria-1" }, ["gladia"]),
    "unavailable",
  );
  assert.equal(slotStatus("stt", { provider: "retired", model: "x" }, ["retired"]), "unavailable");
});

test("a provider the catalogue lacks is labelled by its id", () => {
  assert.equal(providerLabel("stt", "deepgram"), "Deepgram");
  assert.equal(providerLabel("stt", "retired"), "retired");
});

test("the picker splits providers into connected and not connected", () => {
  const view = pickerView("llm", ["openai"], "", OPENAI_STACK.llm);
  assert.deepEqual(names(view.connected), ["OpenAI"]);
  assert.ok(names(view.notConnected).includes("Anthropic"));
  assert.ok(!names(view.notConnected).includes("OpenAI"));
});

test("the picker never offers a provider Bulbula cannot run", () => {
  const view = pickerView("stt", [], "", { provider: "deepgram", model: "nova-3" });
  const listed = new Set([...names(view.connected), ...names(view.notConnected)]);
  for (const provider of ["Gladia", "Soniox"]) {
    assert.ok(!listed.has(provider), `${provider} is not offered`);
  }
  assert.ok(listed.has("Deepgram"));
});

test("with nothing connected, every provider sits under not connected", () => {
  const view = pickerView("tts", [], "", { provider: "sarvam", model: "bulbul:v4-flash" });
  assert.deepEqual(view.connected, []);
  assert.ok(view.notConnected.length > 0);
});

test("the provider the layer uses leads the connected list and its model is marked chosen", () => {
  const view = pickerView("llm", ["anthropic", "openai"], "", OPENAI_STACK.llm);
  assert.deepEqual(names(view.connected), ["OpenAI", "Anthropic"]);
  const chosen = view.connected[0]?.models.filter((model) => model.isSelected);
  assert.deepEqual(
    chosen?.map((model) => model.id),
    ["gpt-4.1-mini"],
  );
});

test("the model a provider starts on is the one marked suggested", () => {
  const view = pickerView("stt", ["deepgram"], "", { provider: "deepgram", model: "nova-2" });
  const suggested = view.connected[0]?.models.filter((model) => model.isSuggested);
  assert.deepEqual(
    suggested?.map((model) => model.id),
    ["nova-3"],
  );
});

test("a search for a model keeps only the matching models and drops providers with none", () => {
  const view = pickerView("stt", ["deepgram", "openai"], "nova-2", {
    provider: "deepgram",
    model: "nova-3",
  });
  assert.deepEqual(names(view.connected), ["Deepgram"]);
  const ids = view.connected[0]?.models.map((model) => model.id) ?? [];
  assert.ok(ids.length > 1);
  assert.ok(ids.every((id) => id.includes("nova-2")));
  assert.deepEqual(view.notConnected, []);
});

test("a search for a provider keeps all of its models, connected or not", () => {
  const connected = pickerView("llm", ["openai"], "open", OPENAI_STACK.llm);
  const openai = findProvider("llm", "openai");
  assert.equal(
    connected.connected[0]?.models.length,
    openai !== undefined && "models" in openai ? openai.models.length : -1,
  );
  assert.ok(connected.connected[0]?.matchesQuery);

  const unconnected = pickerView("llm", [], "anthro", OPENAI_STACK.llm);
  const byName = unconnected.notConnected.find((provider) => provider.id === "anthropic");
  assert.equal(byName?.matchesQuery, true);
});

test("a provider is found through its models too, without claiming the name matched", () => {
  const view = pickerView("llm", [], "anthropic/claude", OPENAI_STACK.llm);
  assert.deepEqual(names(view.notConnected), ["OpenRouter"]);
  assert.equal(view.notConnected[0]?.matchesQuery, false);
});

test("a search is case-insensitive and ignores surrounding space", () => {
  const view = pickerView("llm", ["openai"], "  GPT-4.1  ", OPENAI_STACK.llm);
  assert.deepEqual(names(view.connected), ["OpenAI"]);
  assert.ok(view.connected[0]?.models.every((model) => model.id.includes("gpt-4.1")));
});

test("a search that matches nothing leaves both lists empty", () => {
  const view = pickerView("llm", ["openai"], "zzzz", OPENAI_STACK.llm);
  assert.deepEqual(view.connected, []);
  assert.deepEqual(view.notConnected, []);
});

test("a provider with no model list asks for a model id instead", () => {
  const view = pickerView("llm", ["azure-openai"], "", {
    provider: "openai",
    model: "gpt-4.1-mini",
  });
  const azure = view.connected.find((provider) => provider.id === "azure-openai");
  assert.equal(azure?.hasModelList, false);
  assert.deepEqual(azure?.models, []);
  assert.equal(azure?.modelPrompt?.label, "Deployment name");
  assert.equal(azure?.detail, "Your own model");
});

test("a model the config holds that the registry omits still shows as chosen", () => {
  const view = pickerView("llm", ["openai"], "", { provider: "openai", model: "gpt-9-preview" });
  const own = view.connected[0]?.models.find((model) => model.id === "gpt-9-preview");
  assert.equal(own?.isSelected, true);
  assert.equal(own?.isSuggested, false);
});

test("a custom model on a provider with no list is the chosen one", () => {
  const view = pickerView("llm", ["custom"], "", { provider: "custom", model: "llama3.2" });
  const custom = view.connected.find((provider) => provider.id === "custom");
  assert.deepEqual(
    custom?.models.map((model) => [model.id, model.isSelected]),
    [["llama3.2", true]],
  );
});

test("an unconnected provider says how many models it brings", () => {
  const view = pickerView("tts", [], "", { provider: "sarvam", model: "bulbul:v4-flash" });
  const sarvam = view.notConnected.find((provider) => provider.id === "sarvam");
  assert.equal(sarvam?.detail, "3 models");
});
