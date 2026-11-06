"use client";

import { memo, useMemo } from "react";
import type { Voice } from "@voxai/providers";
import { HelpText, PlayButton, VoiceAvatar, VoiceRow, WaveformScrubber } from "@voxai/ui";
import { placeholderPeaks } from "./decode-peaks";
import type { PlaybackOf, VoiceSample } from "./use-voice-playback";
import { VoiceStatusMark } from "./VoiceStatusMark";
import { sampleFor, voiceDetail, type SampleContext, type SampleMode } from "./voice-text";

/**
 * One voice in the library's list: pick it, play it, and while it speaks, scrub it.
 *
 * Memoised, because the playing voice re-renders many times a second as its playhead moves
 * and the other rows have nothing to say about that. Everything it takes is a primitive or
 * a value that holds still while the voice speaks, and the callbacks are the list's own.
 */

export type VoiceListRowProps = {
  voice: Voice;
  /** The id this row plays under, which keeps its state apart from the same voice elsewhere. */
  playId: string;
  provider: string;
  context: SampleContext;
  mode: SampleMode;
  selected: boolean;
  playback: PlaybackOf;
  peaks: readonly number[] | null;
  failureMessage: string | undefined;
  onPick: (voice: Voice) => void;
  onToggle: (id: string, sample: VoiceSample) => void;
  onSeek: (seconds: number) => void;
};

function VoiceListRowView({
  voice,
  playId,
  context,
  mode,
  selected,
  playback,
  peaks,
  failureMessage,
  onPick,
  onToggle,
  onSeek,
}: VoiceListRowProps) {
  const hasTransport = playback.status === "playing" || playback.status === "paused";
  const stand = useMemo(() => placeholderPeaks(voice.id), [voice.id]);

  return (
    <VoiceRow
      name={voice.name}
      detail={voiceDetail(voice)}
      avatar={<VoiceAvatar seed={voice.id} />}
      selected={selected}
      active={hasTransport}
      onSelect={() => onPick(voice)}
      status={<VoiceStatusMark status={playback.status} />}
      action={
        <PlayButton
          state={playback.status}
          subject={voice.name}
          onPress={() =>
            onToggle(
              playId,
              sampleFor({ id: voice.id, previewUrl: voice.previewUrl }, context, mode),
            )
          }
        />
      }
      className={hasTransport ? "col-span-full" : ""}
    >
      {hasTransport ? (
        <WaveformScrubber
          peaks={peaks ?? stand}
          duration={playback.duration}
          currentTime={playback.currentTime}
          onSeek={onSeek}
          playing={playback.status === "playing"}
          label={`Playback position of ${voice.name}`}
          stepSeconds={1}
        />
      ) : null}
      {failureMessage === undefined ? null : (
        <HelpText tone="error" role="alert">
          {failureMessage}
        </HelpText>
      )}
    </VoiceRow>
  );
}

export const VoiceListRow = memo(VoiceListRowView);
