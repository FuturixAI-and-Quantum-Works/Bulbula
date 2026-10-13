import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig, type AgentConfig } from "@voxai/core";
import { agentBlockers, joinWords, type Connection } from "./agent-readiness";

const AGENT = "agent-1";

const connect = (kind: string, provider: string, lastErrorMessage: string | null = null) =>
  ({ kind, provider, lastErrorMessage }) satisfies Connection;

/** The four providers the default config uses, all connected and healthy. */
const defaultsConnected: readonly Connection[] = [
  connect("stt", "deepgram"),
  connect("llm", "openai"),
  connect("tts", "elevenlabs"),
  connect("telephony", "twilio"),
];

function saved(overrides: Partial<AgentConfig["synthesizer"]> = {}, systemPrompt = "Be brief.") {
  return {
    config: {
      ...defaultAgentConfig,
      synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1", ...overrides },
    } satisfies AgentConfig,
    systemPrompt,
  };
}

const ids = (blockers: ReturnType<typeof agentBlockers>) => blockers.map((blocker) => blocker.id);

describe("agentBlockers for a draft", () => {
  it("lists the builder, every missing provider kind, and the number, in a new workspace", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: null,
      connections: [],
      hasNumber: false,
    });

    assert.deepEqual(ids(blockers), ["unsaved", "providers", "number"]);
    assert.equal(
      blockers[1]?.message,
      "No transcription, model, speech and telephony provider connected",
    );
    assert.equal(blockers[0]?.href, `/agents/${AGENT}`);
    assert.equal(blockers[1]?.href, "/settings/providers");
    assert.equal(blockers[2]?.href, "/numbers");
  });

  it("names only the provider kinds still missing", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: null,
      // AssemblyAI and Anthropic are single-purpose, so they cover only their own kind.
      // Deepgram and OpenAI would also cover speech, which is the point of the next test.
      connections: [connect("stt", "assembly"), connect("llm", "anthropic")],
      hasNumber: true,
    });

    assert.deepEqual(ids(blockers), ["unsaved", "providers"]);
    assert.equal(blockers[1]?.message, "No speech and telephony provider connected");
  });

  it("does not count a provider that cannot run calls as connected", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: null,
      // Sarvam is in the catalogue without an adapter.
      connections: [
        connect("stt", "assembly"),
        connect("llm", "anthropic"),
        connect("tts", "sarvam"),
        connect("telephony", "twilio"),
      ],
      hasNumber: true,
    });

    assert.equal(blockers[1]?.message, "No speech provider connected");
  });

  it("counts a transcription key that can also speak towards speech", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: null,
      // Deepgram does both transcription and Aura speech on one key.
      connections: [connect("stt", "deepgram"), connect("llm", "anthropic")],
      hasNumber: true,
    });

    assert.equal(blockers[1]?.message, "No telephony provider connected");
  });
});

describe("agentBlockers across provider kinds", () => {
  it("lets one OpenAI key serve both transcription and the model", () => {
    // Credentials are stored once per provider id, so the row carries only one kind.
    const config = {
      ...defaultAgentConfig,
      transcriber: { ...defaultAgentConfig.transcriber, provider: "openai", model: "whisper-1" },
    } satisfies AgentConfig;

    const blockers = agentBlockers({
      agentId: AGENT,
      saved: {
        config: { ...config, synthesizer: { ...config.synthesizer, voiceId: "v" } },
        systemPrompt: "hi",
      },
      connections: [
        connect("llm", "openai"),
        connect("tts", "elevenlabs"),
        connect("telephony", "twilio"),
      ],
      hasNumber: true,
    });

    assert.deepEqual(blockers, []);
  });
});

describe("agentBlockers for a saved agent", () => {
  it("has no blockers when the config is complete and its providers are connected", () => {
    assert.deepEqual(
      agentBlockers({
        agentId: AGENT,
        saved: saved(),
        connections: defaultsConnected,
        hasNumber: false,
      }),
      [],
    );
  });

  it("reports a missing voice and an empty prompt", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: saved({ voiceId: "  " }, ""),
      connections: defaultsConnected,
      hasNumber: true,
    });

    assert.deepEqual(ids(blockers), ["voice", "prompt"]);
  });

  it("names the providers the config chose that are not connected", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: saved(),
      connections: [connect("llm", "openai"), connect("telephony", "twilio")],
      hasNumber: true,
    });

    assert.deepEqual(ids(blockers), ["not-connected"]);
    assert.equal(blockers[0]?.message, "Deepgram and ElevenLabs are not connected");
  });

  it("uses the singular for one missing provider", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: saved(),
      connections: defaultsConnected.filter((entry) => entry.kind !== "llm"),
      hasNumber: true,
    });

    assert.equal(blockers[0]?.message, "OpenAI is not connected");
  });

  it("flags a connected provider whose key failed its last check", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: saved(),
      connections: defaultsConnected.map((entry) =>
        entry.provider === "elevenlabs" ? connect("tts", "elevenlabs", "401 Unauthorized") : entry,
      ),
      hasNumber: true,
    });

    assert.deepEqual(ids(blockers), ["failed-check"]);
    assert.equal(blockers[0]?.message, "The ElevenLabs key failed the last check");
  });

  it("needs no credential for the browser leg", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: {
        ...saved(),
        config: { ...saved().config, telephonyProvider: "web" },
      },
      connections: defaultsConnected.filter((entry) => entry.kind !== "telephony"),
      hasNumber: false,
    });

    assert.deepEqual(blockers, []);
  });

  it("does not require an inbound number", () => {
    const blockers = agentBlockers({
      agentId: AGENT,
      saved: saved(),
      connections: defaultsConnected,
      hasNumber: false,
    });

    assert.equal(ids(blockers).includes("number"), false);
  });
});

describe("joinWords", () => {
  it("joins one, two and three words", () => {
    assert.equal(joinWords(["a"]), "a");
    assert.equal(joinWords(["a", "b"]), "a and b");
    assert.equal(joinWords(["a", "b", "c"]), "a, b and c");
  });
});
