"use client";

import { useEffect, useRef, useState } from "react";
import { SectionCard } from "@voxai/ui";
import {
  VoiceSection,
  VoiceSourceProvider,
  type VoiceSectionProps,
  type VoiceSelection,
} from "../../../components/voice-library";
import { sampleVoiceSource } from "./sample-voices";

/**
 * Development only: the voice section in each state a person can meet it in, wired to the
 * sample voices so every play button works without a session.
 */

type Chosen = VoiceSectionProps["value"];

const NO_VOICE: Chosen = { voiceId: "", voiceName: undefined, voiceGender: undefined };
const GREETING = "Namaste, this is Asha from Bulbula. How can I help you today?";
const SARVAM = { provider: "sarvam", model: "bulbul:v2" } as const;
const ELEVENLABS = { provider: "elevenlabs", model: "eleven_turbo_v2_5" } as const;
const DEEPGRAM = { provider: "deepgram", model: "aura-2" } as const;
const CONNECTED = ["sarvam", "elevenlabs"] as const;

type CaseProps = {
  readonly start: Chosen;
  readonly tts: VoiceSectionProps["tts"];
  readonly connected?: readonly string[];
  /** Press Change voice once on mount, which is how `?open=1` shows the library sheet. */
  readonly opensLibrary?: boolean;
};

function VoiceCase({
  start,
  tts: startingTts,
  connected = CONNECTED,
  opensLibrary = false,
}: CaseProps) {
  const [tts, setTts] = useState(startingTts);
  const [value, setValue] = useState(start);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!opensLibrary) return;
    const browse = [...(frame.current?.querySelectorAll("button") ?? [])].find(
      (button) =>
        button.textContent?.includes("Change voice") === true ||
        button.textContent?.includes("Choose a voice") === true,
    );
    browse?.click();
  }, [opensLibrary]);

  const change = (next: VoiceSelection) => {
    setTts({ provider: next.provider, model: next.model });
    setValue({ voiceId: next.voiceId, voiceName: next.voiceName, voiceGender: next.voiceGender });
  };

  return (
    <div ref={frame}>
      <VoiceSection
        tts={tts}
        connectedProviders={connected}
        language="hi-IN"
        greeting={GREETING}
        value={value}
        onChange={change}
      />
    </div>
  );
}

export function VoiceLibraryPreview({ opensLibrary }: { readonly opensLibrary: boolean }) {
  return (
    <VoiceSourceProvider value={sampleVoiceSource}>
      <SectionCard
        id="empty"
        title="No voice yet"
        description="What the card says before a voice is chosen."
      >
        <VoiceCase start={NO_VOICE} tts={SARVAM} />
      </SectionCard>
      <SectionCard
        id="chosen"
        title="A voice chosen"
        description="Sarvam voices have no sample clip, so playing one speaks the greeting."
      >
        <VoiceCase
          start={{ voiceId: "anushka", voiceName: "Anushka", voiceGender: "female" }}
          tts={SARVAM}
        />
      </SectionCard>
      <SectionCard
        id="library"
        title="The library"
        description="Opened on load with ?open=1. ElevenLabs voices carry a clip, and Sample plays it."
      >
        <VoiceCase
          start={{ voiceId: "el-rachel", voiceName: "Rachel", voiceGender: "female" }}
          tts={ELEVENLABS}
          opensLibrary={opensLibrary}
        />
      </SectionCard>
      <SectionCard
        id="error"
        title="A provider list that fails"
        description="Deepgram's list errors, so the library offers Try again and still takes a typed id."
      >
        <VoiceCase start={NO_VOICE} tts={DEEPGRAM} connected={["deepgram"]} />
      </SectionCard>
    </VoiceSourceProvider>
  );
}
