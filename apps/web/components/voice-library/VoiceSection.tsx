"use client";

import { useEffect, useState } from "react";
import type { Voice } from "@voxai/providers";
import { HelpText, Stack } from "@voxai/ui";
import { ChooseVoicePrompt } from "./ChooseVoicePrompt";
import { CurrentVoice } from "./CurrentVoice";
import { SuggestedVoices } from "./SuggestedVoices";
import { useVoiceLists } from "./use-voice-lists";
import { useVoicePlayback } from "./use-voice-playback";
import { VoiceLibraryDialog } from "./VoiceLibraryDialog";
import {
  selectionFor,
  type VoiceChoice,
  type VoiceGender,
  type VoiceSelection,
} from "./voice-selection";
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
 * The body of the voice card, shared by the create page and the editor: the voice the agent
 * has, four to try, and the library behind a button.
 *
 * The parent supplies the card's frame and title. This owns the audio and the voice lists
 * for the card and for the library it opens, so only one sample plays at a time across
 * both, and the list that fills the four suggestions is the one the library shows first.
 *
 * Pressing a suggestion chooses it. Choosing from another provider's tab in the library
 * moves the voice to that provider, so `onChange` carries the provider and model with the
 * voice and the parent merges all of it into its stack.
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

  const hasVoice = value.voiceId !== "";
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

  const choose = (voice: Voice) => {
    const choice: VoiceChoice = {
      voiceId: voice.id,
      voiceName: voice.name,
      voiceGender: voice.gender,
    };
    onChange(selectionFor(tts, tts.provider, choice));
  };

  return (
    <Stack gap="xl">
      {hasVoice ? (
        <CurrentVoice
          voiceId={value.voiceId}
          name={name}
          detail={detail}
          playback={playback.stateOf(featuredId)}
          peaks={playback.peaksFor(featuredId)}
          onToggle={() => playback.toggle(featuredId, featuredSample)}
          onSeek={playback.seek}
          onBrowse={() => setIsLibraryOpen(true)}
        />
      ) : (
        <ChooseVoicePrompt onBrowse={() => setIsLibraryOpen(true)} />
      )}

      {playback.failure?.id === featuredId ? (
        <HelpText tone="error" role="alert">
          {playback.failure.message}
        </HelpText>
      ) : null}

      <SuggestedVoices
        list={list}
        provider={tts.provider}
        context={context}
        chosenId={value.voiceId}
        playback={playback}
        onChoose={choose}
        onRetry={() => lists.retry(tts.provider)}
      />

      {error === undefined ? null : (
        <HelpText tone="error" role="alert">
          {error}
        </HelpText>
      )}

      <VoiceLibraryDialog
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
