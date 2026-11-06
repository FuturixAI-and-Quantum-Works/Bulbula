"use client";

import { useCallback, useEffect, useMemo } from "react";
import Link from "next/link";
import type { Voice } from "@voxai/providers";
import {
  Button,
  ButtonLink,
  Callout,
  EmptyState,
  Grid,
  ScrollRegion,
  Skeleton,
  Text,
} from "@voxai/ui";
import type { VoiceLists } from "./use-voice-lists";
import type { VoicePlayback } from "./use-voice-playback";
import { VoiceListRow } from "./VoiceListRow";
import { modelFor, type VoiceSlot } from "./voice-selection";
import {
  filterVoices,
  orderForLanguage,
  providerName,
  voiceKey,
  type SampleMode,
  type VoiceFilter,
} from "./voice-text";

/**
 * One provider's voices in the library, in whichever state the list is in.
 *
 * Each outcome of asking a provider for its voices gets its own message and its own way
 * forward, because they are different problems: no key (connect it), a provider that does
 * not list voices (type an id), a provider that failed (try again), and a filter that
 * keeps nothing (change the filter).
 */

export const CONNECT_PROVIDERS_HREF = "/connections";
const SKELETON_ROWS = 6;

export type VoiceListProps = {
  provider: string;
  slot: VoiceSlot;
  language: string;
  filter: VoiceFilter;
  mode: SampleMode;
  text: string;
  /** The voice that will be used when the person presses Use. */
  chosen: { readonly provider: string; readonly voiceId: string };
  lists: VoiceLists;
  playback: VoicePlayback;
  onPick: (provider: string, voice: Voice) => void;
};

export function VoiceList({
  provider,
  slot,
  language,
  filter,
  mode,
  text,
  chosen,
  lists,
  playback,
  onPick,
}: VoiceListProps) {
  const { ensure, retry } = lists;
  useEffect(() => ensure(provider), [ensure, provider]);

  const list = lists.listFor(provider);
  const name = providerName(provider);
  const model = modelFor(slot, provider);

  const context = useMemo(
    () => ({ provider, model, language, text }),
    [provider, model, language, text],
  );
  const pick = useCallback((voice: Voice) => onPick(provider, voice), [onPick, provider]);
  const voices = useMemo(
    () =>
      list.status === "ok" ? orderForLanguage(filterVoices(list.voices, filter), language) : [],
    [list, filter, language],
  );

  switch (list.status) {
    case "loading":
      return (
        <Grid
          columns="lg"
          gap="md"
          role="status"
          aria-busy="true"
          aria-label={`Loading ${name} voices`}
        >
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <Skeleton key={index} className="h-16 rounded-lg" />
          ))}
        </Grid>
      );
    case "not_connected":
      return (
        <Callout
          tone="warning"
          title={`${name} is not connected`}
          action={
            <ButtonLink as={Link} href={CONNECT_PROVIDERS_HREF} variant="secondary" size="sm">
              Connect it
            </ButtonLink>
          }
        >
          Connect the key to browse and hear its voices. Until then you can enter a voice id below.
        </Callout>
      );
    case "unsupported":
      return (
        <Text size="sm" tone="muted">
          {name} does not offer a list of voices. Enter a voice id below.
        </Text>
      );
    case "error":
      return (
        <Callout
          tone="danger"
          title="Could not load voices"
          live
          action={
            <Button variant="secondary" size="sm" onClick={() => retry(provider)}>
              Try again
            </Button>
          }
        >
          {list.message} You can still enter a voice id below.
        </Callout>
      );
    case "ok":
      if (voices.length === 0) {
        return (
          <EmptyState
            compact
            title="No voices match"
            description="Try a different name or language, or enter a voice id below."
          />
        );
      }
      return (
        <ScrollRegion label={`${name} voices`} className="max-h-voice-list">
          <Grid as="ul" columns="lg" gap="md" align="start" className="m-0 list-none p-0">
            {voices.map((voice) => {
              const playId = `row:${voiceKey(provider, voice.id)}`;
              const state = playback.stateOf(playId);
              return (
                <VoiceListRow
                  key={voice.id}
                  voice={voice}
                  playId={playId}
                  provider={provider}
                  context={context}
                  mode={mode}
                  selected={chosen.provider === provider && chosen.voiceId === voice.id}
                  playback={state}
                  peaks={state.status === "idle" ? null : playback.peaksFor(playId)}
                  failureMessage={
                    playback.failure?.id === playId ? playback.failure.message : undefined
                  }
                  onPick={pick}
                  onToggle={playback.toggle}
                  onSeek={playback.seek}
                />
              );
            })}
          </Grid>
        </ScrollRegion>
      );
  }
}
