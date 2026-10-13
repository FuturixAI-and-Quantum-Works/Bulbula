import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tallyAgentUsage, usageKey } from "./provider-usage";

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
