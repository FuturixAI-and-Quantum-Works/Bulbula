"use client";

import { useMemo } from "react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  Card,
  Icon,
  PlayButton,
  Row,
  ShimmeringText,
  Stack,
  Text,
  VoiceAvatar,
  WaveformScrubber,
} from "@voxai/ui";
import { placeholderPeaks } from "./decode-peaks";
import type { PlaybackOf } from "./use-voice-playback";
import { clock } from "./voice-text";

/**
 * The voice the agent has now: its name, who provides it, and a player that says the first
 * line in it.
 *
 * The waveform is the real sample once it has played, and a stand-in drawn from the voice's
 * id until then, so the player has a shape before it has any sound. It is the same strip
 * the call recordings use, so it scrubs by pointer and by keyboard.
 */

export type CurrentVoiceProps = {
  voiceId: string;
  name: string;
  /** Language, gender and provider on one line. */
  detail: string;
  playback: PlaybackOf;
  peaks: readonly number[] | null;
  onToggle: () => void;
  onSeek: (seconds: number) => void;
  onBrowse: () => void;
};

export function CurrentVoice({
  voiceId,
  name,
  detail,
  playback,
  peaks,
  onToggle,
  onSeek,
  onBrowse,
}: CurrentVoiceProps) {
  const stand = useMemo(() => placeholderPeaks(voiceId), [voiceId]);
  const isHeard = playback.status === "playing" || playback.status === "paused";

  return (
    <Stack gap="lg">
      <Row gap="lg">
        <VoiceAvatar seed={voiceId} size="lg" />
        <Stack gap="none" grow className="basis-40">
          <Text size="lg" weight="medium" truncate>
            {name}
          </Text>
          <Text size="sm" tone="muted" truncate>
            {detail}
          </Text>
        </Stack>
        <Button
          variant="secondary"
          size="sm"
          endIcon={<Icon icon={ArrowRight01Icon} />}
          onClick={onBrowse}
        >
          Browse voices
        </Button>
      </Row>
      <Card variant="sunken" padding="sm">
        <Row gap="md">
          <PlayButton size="lg" state={playback.status} subject={name} onPress={onToggle} />
          <WaveformScrubber
            peaks={peaks ?? stand}
            duration={playback.duration}
            currentTime={playback.currentTime}
            onSeek={onSeek}
            playing={playback.status === "playing"}
            label={`Playback position of ${name}`}
            stepSeconds={1}
            hideTimes
            className="min-w-0 flex-1 basis-40"
          />
          <Text as="span" size="data" mono tone="muted" className="w-24 shrink-0 text-end">
            {playback.status === "loading" ? (
              <ShimmeringText>Generating…</ShimmeringText>
            ) : isHeard ? (
              `${clock(playback.currentTime)} / ${clock(playback.duration)}`
            ) : (
              "Press play"
            )}
          </Text>
        </Row>
      </Card>
    </Stack>
  );
}
