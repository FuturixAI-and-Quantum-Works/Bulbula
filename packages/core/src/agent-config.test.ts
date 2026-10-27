import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentConfigSchema, defaultAgentConfig, runnableAgentConfigSchema } from "./agent-config";

const runnableConfig = {
  ...defaultAgentConfig,
  synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
};

describe("runnableAgentConfigSchema", () => {
  it("tells the user to choose a voice when the voice id is empty", () => {
    const parsed = runnableAgentConfigSchema.safeParse(defaultAgentConfig);

    assert.equal(parsed.success, false);
    assert.deepEqual(
      parsed.error?.issues.map((issue) => [issue.path.join("."), issue.message]),
      [["synthesizer.voiceId", "Choose a voice. The agent cannot take a call without one."]],
    );
  });

  it("accepts a config whose providers all have adapters", () => {
    assert.equal(runnableAgentConfigSchema.safeParse(runnableConfig).success, true);
  });

  it("accepts every OpenAI-compatible model provider", () => {
    for (const provider of ["groq", "mistral", "azure-openai", "custom"]) {
      const parsed = runnableAgentConfigSchema.safeParse({
        ...runnableConfig,
        llm: { ...runnableConfig.llm, provider, model: "some-model" },
      });
      assert.equal(parsed.success, true, provider);
    }
  });

  it("rejects each non-runnable provider at its own field, naming the provider", () => {
    const parsed = runnableAgentConfigSchema.safeParse({
      ...runnableConfig,
      transcriber: { ...runnableConfig.transcriber, provider: "gladia", model: "solaria-1" },
      synthesizer: { ...runnableConfig.synthesizer, provider: "rime", model: "arcana" },
      telephonyProvider: "sip",
    });

    assert.equal(parsed.success, false);
    assert.deepEqual(
      parsed.error?.issues.map((issue) => [issue.path.join("."), issue.message]),
      [
        [
          "transcriber.provider",
          "Bulbula cannot run calls on Gladia yet. Choose a different transcription provider.",
        ],
        [
          "synthesizer.provider",
          "Bulbula cannot run calls on Rime yet. Choose a different voice provider.",
        ],
        [
          "telephonyProvider",
          "Bulbula cannot run calls on SIP trunk yet. Choose a different telephony provider.",
        ],
      ],
    );
  });

  it("leaves the read schema accepting stored configs that name a non-runnable provider", () => {
    const stored = {
      ...runnableConfig,
      transcriber: { ...runnableConfig.transcriber, provider: "assembly" },
    };
    assert.equal(agentConfigSchema.safeParse(stored).success, true);
  });
});
