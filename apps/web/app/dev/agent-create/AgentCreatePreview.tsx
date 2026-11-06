"use client";

import { useMemo, useState } from "react";
import { AgentCreate, type AgentCreateActions } from "../../../components/agent-create/AgentCreate";
import { VoiceSourceProvider, type VoiceSource } from "../../../components/voice-library";
import type { AgentSetupResult } from "../../(dashboard)/agents/setup-actions";
import { fakeActions } from "../stack/StackPreview";
import { sampleVoiceSource } from "../voice-library/sample-voices";

/**
 * Development only: the create page wired to stand-ins for every server action, so it can
 * be used end to end without a session. Voices and samples come from the voice library's
 * fixture, saving a key in the connect sheet adds that provider to the connected list (as
 * the page's refresh does for real), and Create answers the way `mode` says.
 */

export type CreateMode = "taken" | "error" | "ok";

const LATENCY_MS = 700;
const SAMPLE_AGENT_ID = "00000000-0000-4000-8000-000000000001";

function wait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LATENCY_MS);
  });
}

async function fakeCreate(mode: CreateMode): Promise<AgentSetupResult> {
  await wait();
  switch (mode) {
    case "ok":
      return { status: "created", agentId: SAMPLE_AGENT_ID };
    case "error":
      return { status: "error", message: "The agent could not be saved. Try again in a moment." };
    case "taken":
      return {
        status: "invalid",
        message: "That name is taken.",
        fieldErrors: { name: "Another agent in this workspace already has this name." },
      };
  }
}

const GENERIC_VOICES: readonly (readonly [string, "female" | "male"])[] = [
  ["Nova", "female"],
  ["Onyx", "male"],
  ["Sage", "female"],
  ["Ash", "male"],
  ["Coral", "female"],
  ["Echo", "male"],
];

/**
 * The library fixture knows Sarvam, ElevenLabs and a failing Deepgram. The create page can
 * land on any provider, so every other one gets the same six voices, speaking English.
 */
const voiceSource: VoiceSource = {
  speak: sampleVoiceSource.speak,
  listVoices: async (provider) => {
    if (provider === "sarvam" || provider === "elevenlabs") {
      return sampleVoiceSource.listVoices(provider);
    }
    await wait();
    return {
      status: "ok",
      voices: GENERIC_VOICES.map(([name, gender]) => ({
        id: `${provider}-${name.toLowerCase()}`,
        name,
        gender,
        languages: ["en-US", "en-IN"],
      })),
    };
  },
};

export function AgentCreatePreview({
  connected,
  mode,
}: {
  readonly connected: readonly string[];
  readonly mode: CreateMode;
}) {
  const [connectedNow, setConnectedNow] = useState(connected);

  const actions = useMemo<AgentCreateActions>(() => {
    const connect = fakeActions("ok");
    return {
      connect: {
        test: connect.test,
        save: async (target, values) => {
          const saved = await connect.save(target, values);
          if (saved.status === "saved") {
            setConnectedNow((current) =>
              current.includes(target.provider) ? current : [...current, target.provider],
            );
          }
          return saved;
        },
      },
      create: () => fakeCreate(mode),
    };
  }, [mode]);

  return (
    <VoiceSourceProvider value={voiceSource}>
      <AgentCreate connectedProviders={connectedNow} actions={actions} />
    </VoiceSourceProvider>
  );
}
