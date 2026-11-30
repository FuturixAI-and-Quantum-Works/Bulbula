"use client";

import { useEffect, useState } from "react";
import { HelpText, Stack } from "@voxai/ui";
import { CurrentVoice } from "./CurrentVoice";
import { useVoiceLists } from "./use-voice-lists";
import { useVoicePlayback } from "./use-voice-playback";
import { VoiceLibrarySheet } from "./VoiceLibrarySheet";
import { type VoiceGender, type VoiceSelection } from "./voice-selection";
import {
  defaultSampleLine,
  providerName,
  sampleFor,
  storedVoiceDetail,
  voiceDetail,
  voiceKey,
  type SampleContext,
} from "./voice-text";

export type { VoiceSelection } from "./voice-selection";

/**
 * The voice, shared by the create page and the editor: one row for the voice the agent has,
 * and the library in a sheet behind its button.
 *
 * The parent supplies the card's frame. This owns the audio and the voice lists for the row
 * and for the library it opens, so only one sample plays at a time across both, and a list
 * fetched for the row is not fetched again when the sheet opens.
 *
 * Choosing from another provider's tab in the library moves the voice to that provider, so
 * `onChange` carries the provider and model with the voice and the parent merges all of it
 * into its stack.
 */

export type VoiceSectionProps = {
  /** The stack's current voice slot. */
  tts: { provider: string; model: string };
  /** Connected provider ids; those with a runnable text-to-speech entry are the ones offered. */
  connectedProviders: readonly string[];
  language: string;
  greeting: string;
  value: {
    voiceId: string;
    voiceName: string | undefined;
    voiceGender: VoiceGender | undefined;
  };
  onChange: (next: VoiceSelection) => void;
  error?: string | undefined;
};

export function VoiceSection({
  tts,
  connectedProviders,
  language,
  greeting,
  value,
  onChange,
  error,
}: VoiceSectionProps) {
  const playback = useVoicePlayback();
  const lists = useVoiceLists();
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);

  const { ensure } = lists;
  useEffect(() => ensure(tts.provider), [ensure, tts.provider]);
  const list = lists.listFor(tts.provider);

  const hasGreeting = greeting.trim() !== "";
  const context: SampleContext = {
    provider: tts.provider,
    model: tts.model,
    language,
    text: hasGreeting ? greeting : defaultSampleLine(language),
  };

  const catalogued =
    list.status === "ok" ? list.voices.find((voice) => voice.id === value.voiceId) : undefined;
  const name = value.voiceName ?? catalogued?.name ?? value.voiceId;
  const detail =
    catalogued === undefined
      ? storedVoiceDetail(value.voiceGender, tts.provider)
      : `${voiceDetail(catalogued)} · ${providerName(tts.provider)}`;

  const featuredId = `featured:${voiceKey(tts.provider, value.voiceId)}`;
  const featuredSample = sampleFor(
    { id: value.voiceId, previewUrl: catalogued?.previewUrl },
    context,
    hasGreeting ? "greeting" : "clip",
  );

  return (
    <Stack gap="sm">
      <CurrentVoice
        voiceId={value.voiceId}
        name={name}
        detail={detail}
        playback={playback.stateOf(featuredId)}
        onToggle={() => playback.toggle(featuredId, featuredSample)}
        onBrowse={() => setIsLibraryOpen(true)}
      />

      {playback.failure?.id === featuredId ? (
        <HelpText tone="error" role="alert">
          {playback.failure.message}
        </HelpText>
      ) : null}

      {error === undefined ? null : (
        <HelpText tone="error" role="alert">
          {error}
        </HelpText>
      )}

      <VoiceLibrarySheet
        open={isLibraryOpen}
        onOpenChange={setIsLibraryOpen}
        tts={tts}
        connectedProviders={connectedProviders}
        language={language}
        greeting={greeting}
        value={value}
        onSelect={onChange}
        playback={playback}
        lists={lists}
      />
    </Stack>
  );
}
