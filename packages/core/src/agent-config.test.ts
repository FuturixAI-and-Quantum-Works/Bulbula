import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentConfigSchema, defaultAgentConfig, runnableAgentConfigSchema } from "./agent-config";

const runnableConfig = {
  ...defaultAgentConfig,
  synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
};

describe("runnableAgentConfigSchema", () => {
  it("accepts a config whose providers all have adapters", () => {
    assert.equal(runnableAgentConfigSchema.safeParse(runnableConfig).success, true);
  });

  it("rejects each non-runnable provider at its own field, naming the provider", () => {
    const parsed = runnableAgentConfigSchema.safeParse({
      ...runnableConfig,
      transcriber: { ...runnableConfig.transcriber, provider: "assembly", model: "universal" },
      llm: { ...runnableConfig.llm, provider: "groq", model: "llama-3.3-70b-versatile" },
      synthesizer: { ...runnableConfig.synthesizer, provider: "deepgram", model: "aura-2" },
      telephonyProvider: "exotel",
    });

    assert.equal(parsed.success, false);
    assert.deepEqual(
      parsed.error?.issues.map((issue) => [issue.path.join("."), issue.message]),
      [
        [
          "transcriber.provider",
          "VoxAI cannot run calls on AssemblyAI yet. Choose a different transcription provider.",
        ],
        ["llm.provider", "VoxAI cannot run calls on Groq yet. Choose a different model provider."],
        [
          "synthesizer.provider",
          "VoxAI cannot run calls on Deepgram Aura yet. Choose a different voice provider.",
        ],
        [
          "telephonyProvider",
          "VoxAI cannot run calls on Exotel yet. Choose a different telephony provider.",
        ],
      ],
    );
  });

  it("leaves the read schema accepting stored configs that name a non-runnable provider", () => {
    const stored = { ...runnableConfig, llm: { ...runnableConfig.llm, provider: "groq" } };
    assert.equal(agentConfigSchema.safeParse(stored).success, true);
  });
});
