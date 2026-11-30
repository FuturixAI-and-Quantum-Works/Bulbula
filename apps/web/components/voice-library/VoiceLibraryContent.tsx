"use client";

import { useState } from "react";
import type { Voice } from "@voxai/providers";
import { Disclosure, Stack, TabPanel, Tabs, Text, TextLink } from "@voxai/ui";
import Link from "next/link";
import { HearThemSay } from "./HearThemSay";
import type { VoiceLists } from "./use-voice-lists";
import type { VoicePlayback } from "./use-voice-playback";
import { VoiceFilters } from "./VoiceFilters";
import { VoiceIdField } from "./VoiceIdField";
import { CONNECT_PROVIDERS_HREF, VoiceList } from "./VoiceList";
import { modelFor, type VoiceChoice, type VoiceSlot } from "./voice-selection";
import {
  ALL_LANGUAGES,
  defaultSampleLine,
  languageOptions,
  voiceKey,
  type SampleMode,
  type TtsProviderChoice,
  type VoiceFilter,
} from "./voice-text";

/**
 * Everything inside the library sheet: the line to hear, the filters, the providers'
 * voices and the box for an id typed by hand.
 *
 * Mounted only while the sheet is open, so each opening starts clean: the search is empty,
 * the first tab is showing and the text is the agent's greeting again. The choice itself
 * lives in the sheet, whose footer has to act on it.
 */

export type VoiceDraft = VoiceChoice & { readonly provider: string };

export type VoiceLibraryContentProps = {
  slot: VoiceSlot;
  choices: readonly TtsProviderChoice[];
  language: string;
  greeting: string;
  draft: VoiceDraft;
  onDraftChange: (draft: VoiceDraft) => void;
  playback: VoicePlayback;
  lists: VoiceLists;
};

const NO_FILTER: VoiceFilter = { query: "", language: ALL_LANGUAGES, gender: "any" };

export function VoiceLibraryContent({
  slot,
  choices,
  language,
  greeting,
  draft,
  onDraftChange,
  playback,
  lists,
}: VoiceLibraryContentProps) {
  const hasGreeting = greeting.trim() !== "";
  const [activeProvider, setActiveProvider] = useState(
    choices.some((choice) => choice.id === draft.provider)
      ? draft.provider
      : (choices[0]?.id ?? slot.provider),
  );
  const [filter, setFilter] = useState(NO_FILTER);
  const [mode, setMode] = useState<SampleMode>(hasGreeting ? "greeting" : "clip");
  const [text, setText] = useState(hasGreeting ? greeting : defaultSampleLine(language));
  const [typedId, setTypedId] = useState("");

  const activeList = lists.listFor(activeProvider);
  const languages = activeList.status === "ok" ? languageOptions(activeList.voices) : [];
  // A language picked on one provider's tab may not exist on the next. The filter then
  // reads as "all" instead of keeping a choice that hides every voice.
  const effectiveFilter = languages.some((option) => option.value === filter.language)
    ? filter
    : { ...filter, language: ALL_LANGUAGES };

  const pick = (provider: string, voice: Voice) => {
    setTypedId("");
    onDraftChange({
      provider,
      voiceId: voice.id,
      voiceName: voice.name,
      voiceGender: voice.gender,
    });
  };

  const type = (value: string) => {
    setTypedId(value);
    const voiceId = value.trim();
    if (voiceId === "") return;
    onDraftChange({
      provider: activeProvider,
      voiceId,
      voiceName: undefined,
      voiceGender: undefined,
    });
  };

  const typedPlayId = `typed:${voiceKey(activeProvider, typedId.trim())}`;
  const playTyped = () =>
    playback.toggle(typedPlayId, {
      kind: "speech",
      provider: activeProvider,
      model: modelFor(slot, activeProvider),
      voiceId: typedId.trim(),
      text,
      language,
      fallbackUrl: undefined,
    });

  const listFor = (provider: string) => (
    <VoiceList
      provider={provider}
      slot={slot}
      language={language}
      filter={effectiveFilter}
      mode={mode}
      text={text}
      chosen={draft}
      lists={lists}
      playback={playback}
      onPick={pick}
    />
  );

  return (
    <Stack gap="lg">
      {/*
        Folded: the voices already say the agent's first line, which is what most people want
        to judge them on. Changing the words or hearing the providers' own clips is a detour.
      */}
      <Disclosure
        label="What the voices say"
        meta={mode === "greeting" ? "Your first line" : "Provider samples"}
      >
        <HearThemSay
          mode={mode}
          onModeChange={setMode}
          text={text}
          onTextChange={setText}
          language={language}
        />
      </Disclosure>
      <VoiceFilters filter={effectiveFilter} onChange={setFilter} languages={languages} />
      {choices.length > 1 ? (
        <Tabs
          label="Voice provider"
          tabs={choices.map((choice) => ({ value: choice.id, label: choice.name }))}
          value={activeProvider}
          onValueChange={setActiveProvider}
        >
          {choices.map((choice) => (
            <TabPanel key={choice.id} value={choice.id} className="pt-4">
              {listFor(choice.id)}
            </TabPanel>
          ))}
        </Tabs>
      ) : (
        listFor(activeProvider)
      )}
      <VoiceIdField
        value={typedId}
        onChange={type}
        playback={playback.stateOf(typedPlayId)}
        onPlay={playTyped}
      />
      <Text size="xs" tone="subtle">
        Want voices from another provider?{" "}
        <TextLink as={Link} href={CONNECT_PROVIDERS_HREF} tone="accent" variant="inline">
          Connect it
        </TextLink>
        .
      </Text>
    </Stack>
  );
}
