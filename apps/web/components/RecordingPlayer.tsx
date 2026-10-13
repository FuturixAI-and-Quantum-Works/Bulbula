"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Row, Stack, Text, WaveformScrubber } from "@voxai/ui";

/**
 * Playback for a call's recording.
 *
 * A client component because playback is state: an `<audio>` element has to be
 * driven by handlers and its position read on a timer, neither of which a server
 * component can do.
 *
 * ## The audio element is hidden, not absent
 *
 * A native `<audio controls>` would come with the browser's own control bar, which
 * cannot be styled and therefore cannot carry a single theme token — the exact
 * bypass AGENTS.md §3 forbids, and it would look like a different product sitting
 * inside the page. So the element does the decoding and the buffering and shows
 * nothing, and `WaveformScrubber` plus one button is the interface.
 *
 * Keeping the real element is what makes this work at all: it brings streaming with
 * range requests, so a twenty-minute recording starts playing immediately rather
 * than after a full download, plus the OS media keys and the browser's own codec
 * support.
 *
 * ## Why the position is polled rather than driven by `timeupdate`
 *
 * `timeupdate` fires roughly four times a second, which is visibly jerky for a
 * playhead. An animation frame loop runs at the display's rate and stops when
 * playback stops, so it costs nothing while paused.
 */

export type RecordingPlayerProps = {
  /** Where the audio can be fetched from. */
  src: string;
  /**
   * Peaks for the waveform, or empty when none have been computed.
   *
   * Empty is the honest case today: nothing writes peaks yet, and a flat strip that
   * still seeks correctly is better than a fabricated shape a user would scrub to
   * and hear silence. See `getRecordingPeaks`.
   */
  peaks: readonly number[];
  /** The call's duration in seconds, for the scrubber before metadata loads. */
  durationSec: number;
};

/**
 * A flat waveform, for a recording whose peaks have not been computed.
 *
 * A low uniform level rather than zeros, so the strip reads as "a recording with no
 * waveform yet" instead of as silence. It must not look like real audio, which is
 * why it is flat rather than shaped.
 */
const FLAT_PEAKS = Array.from({ length: 120 }, () => 0.18);

export function RecordingPlayer({ src, peaks, durationSec }: RecordingPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  /**
   * The duration the audio itself reports, which is authoritative once it arrives.
   * `durationSec` from the call record is the carrier's billed duration and can
   * differ from the file by a second or two, and scrubbing against the wrong total
   * puts the playhead in the wrong place.
   */
  const [loadedDuration, setLoadedDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  // Follows the playhead at the display's frame rate while playing, and not at all
  // while paused.
  useEffect(() => {
    if (!playing) return;

    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const audio = audioRef.current;
      if (audio !== null) {
        setCurrentTime(audio.currentTime);
      }
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (audio === null) return;

    if (audio.paused) {
      // `play()` returns a promise that rejects when the browser blocks playback —
      // an autoplay policy, or a format it cannot decode. Unhandled it is an
      // unhandled rejection in the console and a button that silently does nothing.
      void audio.play().catch(() => {
        setFailed(true);
        setPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, []);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (audio === null) return;
    audio.currentTime = seconds;
    // Set here as well as in the frame loop, so a seek while paused moves the
    // playhead immediately rather than waiting for the next play.
    setCurrentTime(seconds);
  }, []);

  const duration = loadedDuration ?? durationSec;

  if (failed) {
    return (
      // Deliberately does not guess at the cause. The fetch can fail because storage
      // is not configured, because the session expired mid-page, or because the
      // browser cannot decode the format — and naming the wrong one sends the reader
      // looking in the wrong place.
      <Text size="sm" tone="danger">
        This recording could not be played. The audio could not be fetched or decoded.
      </Text>
    );
  }

  return (
    <Stack gap="sm">
      <Row gap="md" align="center" wrap={false}>
        <IconButton
          icon={<Icon icon={playing ? PauseIcon : PlayIcon} size="sm" />}
          // The label changes with the state, because a button whose icon changes but
          // whose name does not leaves a screen reader user unsure which it is now.
          label={playing ? "Pause recording" : "Play recording"}
          variant="secondary"
          onClick={toggle}
        />
        <WaveformScrubber
          peaks={peaks.length === 0 ? FLAT_PEAKS : peaks}
          duration={duration}
          currentTime={currentTime}
          onSeek={seek}
          playing={playing}
          label="Recording position"
          className="grow"
        />
      </Row>

      {peaks.length === 0 ? (
        // Said plainly rather than left as a mystery. A flat strip with no
        // explanation reads as a broken waveform.
        <Text size="xxs" tone="subtle">
          The waveform is not available for this recording. Playback and seeking work.
        </Text>
      ) : null}

      {/*
        No `controls`, so the browser's own bar never renders. `preload="metadata"`
        fetches the duration and nothing else, which is what makes a page with a
        twenty-minute recording cheap to open.
      */}
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          // Reset to the start, so pressing play again replays rather than doing
          // nothing because the position is already at the end.
          setCurrentTime(0);
          const audio = audioRef.current;
          if (audio !== null) audio.currentTime = 0;
        }}
        onError={() => setFailed(true)}
        onLoadedMetadata={(event) => {
          const loaded = event.currentTarget.duration;
          // A streamed file of unknown length reports `Infinity`, which would make
          // every scrub position NaN.
          if (Number.isFinite(loaded) && loaded > 0) {
            setLoadedDuration(loaded);
          }
        }}
      />
    </Stack>
  );
}
