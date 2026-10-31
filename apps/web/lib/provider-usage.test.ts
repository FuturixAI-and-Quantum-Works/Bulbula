import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  tallyAgentNames,
  tallyAgentUsage,
  tallyKnowledgeBaseUsage,
  usageKey,
} from "./provider-usage";

const config = (llm: string, stt: string, tts: string, carrier: string) =>
  ({
    transcriber: { provider: stt },
    llm: { provider: llm },
    synthesizer: { provider: tts },
    telephonyProvider: carrier,
  }) as const;

describe("tallyAgentUsage", () => {
  it("counts an agent once under each kind it names, so a shared id shows per row", () => {
    const counts = tallyAgentUsage([
      config("openai", "deepgram", "openai", "twilio"),
      config("openai", "deepgram", "elevenlabs", "twilio"),
      config("groq", "assembly", "elevenlabs", "vonage"),
    ]);

    assert.equal(counts.get(usageKey("llm", "openai")), 2);
    assert.equal(counts.get(usageKey("tts", "openai")), 1);
    assert.equal(counts.get(usageKey("tts", "elevenlabs")), 2);
    assert.equal(counts.get(usageKey("stt", "deepgram")), 2);
    assert.equal(counts.get(usageKey("telephony", "twilio")), 2);
    assert.equal(counts.get(usageKey("telephony", "vonage")), 1);
  });

  it("keeps kinds apart: the same id under another kind is not a use", () => {
    const counts = tallyAgentUsage([config("openai", "deepgram", "elevenlabs", "twilio")]);
    assert.equal(counts.get(usageKey("stt", "openai")), undefined);
  });

  it("returns nothing for no agents", () => {
    assert.equal(tallyAgentUsage([]).size, 0);
  });
});

describe("tallyAgentNames", () => {
  it("lists agent names under each provider in the order given, matching the counts", () => {
    const agents = [
      { name: "Clinic reception", config: config("openai", "deepgram", "elevenlabs", "twilio") },
      { name: "Lead qualifier", config: config("openai", "deepgram", "sarvam", "plivo") },
    ];
    const names = tallyAgentNames(agents);
    const counts = tallyAgentUsage(agents.map((agent) => agent.config));

    assert.deepEqual(names.get(usageKey("llm", "openai")), ["Clinic reception", "Lead qualifier"]);
    assert.deepEqual(names.get(usageKey("tts", "sarvam")), ["Lead qualifier"]);
    for (const [key, count] of counts) assert.equal(names.get(key)?.length, count);
  });
});

describe("tallyKnowledgeBaseUsage", () => {
  it("counts a built-in base under its embedding key and a hosted base under its store only", () => {
    const counts = tallyKnowledgeBaseUsage([
      { backend: "builtin", embeddingCredentialProvider: "openai" },
      { backend: "builtin", embeddingCredentialProvider: null },
      { backend: "supermemory", embeddingCredentialProvider: null },
      // A hosted base never embeds, whatever its leftover embedding columns say.
      { backend: "mem0", embeddingCredentialProvider: "openai" },
    ]);

    assert.deepEqual(
      counts,
      new Map([
        [usageKey("llm", "openai"), 1],
        [usageKey("knowledge", "supermemory"), 1],
        [usageKey("knowledge", "mem0"), 1],
      ]),
    );
  });
});
