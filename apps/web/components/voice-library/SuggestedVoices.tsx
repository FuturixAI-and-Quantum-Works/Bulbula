"use client";

import { useId, useMemo } from "react";
import Link from "next/link";
import type { Voice } from "@voxai/providers";
import {
  Button,
  ButtonLink,
  Grid,
  HelpText,
  PlayButton,
  Skeleton,
  Stack,
  Text,
  VoiceAvatar,
  VoiceTile,
} from "@voxai/ui";
import type { VoiceListState } from "./use-voice-lists";
import type { VoicePlayback } from "./use-voice-playback";
import { VoiceStatusMark } from "./VoiceStatusMark";
import { CONNECT_PROVIDERS_HREF } from "./VoiceList";
import {
  languageName,
  providerName,
  sampleFor,
  speaksLanguage,
  suggestVoices,
  SUGGESTION_COUNT,
  voiceDetail,
  voiceKey,
  type SampleContext,
} from "./voice-text";

/**
 * Four voices to press play on without opening the library.
 *
 * Taken from the agent's current provider, the chosen voice first and then voices that
 * speak the agent's language. Pressing a tile chooses that voice at once, and the play
 * control in its corner only plays it. Where the provider's list cannot be had, the card
 * says why in a line and the library still opens, because typing an id needs no list.
 */

/** Two columns on a phone and four beside each other from the medium breakpoint up. */
const TILE_COLUMNS = "grid-cols-2 md:grid-cols-4";

export type SuggestedVoicesProps = {
  list: VoiceListState;
  provider: string;
  context: SampleContext;
  chosenId: string;
  playback: VoicePlayback;
  onChoose: (voice: Voice) => void;
  onRetry: () => void;
};

export function SuggestedVoices({
  list,
  provider,
  context,
  chosenId,
  playback,
  onChoose,
  onRetry,
}: SuggestedVoicesProps) {
  const headingId = useId();
  const name = providerName(provider);
  const voices = useMemo(
    () => (list.status === "ok" ? suggestVoices(list.voices, context.language, chosenId) : []),
    [list, context.language, chosenId],
  );

  if (list.status === "loading") {
    return (
      <Grid
        columns="xs"
        gap="md"
        role="status"
        aria-busy="true"
        aria-label={`Loading ${name} voices`}
        className={TILE_COLUMNS}
      >
        {Array.from({ length: SUGGESTION_COUNT }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-lg" />
        ))}
      </Grid>
    );
  }

  if (list.status === "not_connected") {
    return (
      <Stack gap="sm" align="start">
        <Text size="sm" tone="muted">
          {name} is not connected, so there are no voices to try yet.
        </Text>
        <ButtonLink as={Link} href={CONNECT_PROVIDERS_HREF} variant="secondary" size="sm">
          Connect {name}
        </ButtonLink>
      </Stack>
    );
  }

  if (list.status === "unsupported") {
    return (
      <Text size="sm" tone="muted">
        {name} does not offer a list of voices. Browse voices to enter an id.
      </Text>
    );
  }

  if (list.status === "error") {
    return (
      <Stack gap="sm" align="start">
        <Text size="sm" tone="danger" role="alert">
          {list.message}
        </Text>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </Stack>
    );
  }

  if (voices.length === 0) return null;

  const heading = voices.some((voice) => speaksLanguage(voice, context.language))
    ? `${languageName(context.language)} voices`
    : "Voices to try";

  return (
    <Stack gap="sm">
      <Text id={headingId} size="sm" weight="medium">
        {heading}
      </Text>
      <Grid
        as="ul"
        columns="xs"
        gap="md"
        aria-labelledby={headingId}
        className={`m-0 list-none p-0 ${TILE_COLUMNS}`}
      >
        {voices.map((voice) => {
          const playId = `tile:${voiceKey(provider, voice.id)}`;
          const state = playback.stateOf(playId);
          return (
            <VoiceTile
              key={voice.id}
              name={voice.name}
              detail={voiceDetail(voice)}
              avatar={<VoiceAvatar seed={voice.id} />}
              selected={voice.id === chosenId}
              active={state.status === "playing" || state.status === "paused"}
              onSelect={() => onChoose(voice)}
              status={
                state.status === "idle" ? undefined : <VoiceStatusMark status={state.status} />
              }
              action={
                <PlayButton
                  state={state.status}
                  subject={voice.name}
                  onPress={() =>
                    playback.toggle(
                      playId,
                      sampleFor({ id: voice.id, previewUrl: voice.previewUrl }, context, "clip"),
                    )
                  }
                />
              }
            />
          );
        })}
      </Grid>
      {playback.failure?.id.startsWith("tile:") === true ? (
        <HelpText tone="error" role="alert">
          {playback.failure.message}
        </HelpText>
      ) : null}
    </Stack>
  );
}
