"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download01Icon,
  GoBackward10SecIcon,
  GoForward10SecIcon,
  PauseIcon,
  PlayIcon,
} from "@hugeicons/core-free-icons";
import {
  Button,
  ButtonLink,
  Icon,
  IconButton,
  Row,
  SeriesKey,
  Stack,
  Text,
  WaveformScrubber,
} from "@voxai/ui";
import { formatDuration } from "../lib/format";
import { useCallPlayback } from "./CallPlayback";

/**
 * Playback for a call's recording.
 *
 * The interaction design follows ElevenLabs UI's audio player and transcript viewer
 * (https://ui.elevenlabs.io/docs/components), rebuilt on our primitives and tokens
 * rather than ported: a play button, a scrubbable waveform with elapsed and total time,
 * a 10-second skip each way, a playback-speed cycle, and a download. The part that
 * matters most for a call is the link to the transcript: the player reports its
 * position so the turn being heard is marked, and a turn's "play from here" seeks it.
 *
 * A client component because playback is state: an `<audio>` element has to be driven
 * by handlers and its position read on a timer, neither of which a server component can
 * do.
 *
 * ## The audio element is hidden, not absent
 *
 * A native `<audio controls>` would come with the browser's own control bar, which
 * cannot be styled and therefore cannot carry a single theme token — the exact bypass
 * AGENTS.md §3 forbids, and it would look like a different product sitting inside the
 * page. So the element does the decoding and the buffering and shows nothing, and the
 * primitives below are the interface.
 *
 * Keeping the real element is what makes this work at all: it brings streaming with
 * range requests, so a twenty-minute recording starts playing immediately rather than
 * after a full download, plus the OS media keys and the browser's own codec support.
 *
 * ## Why the position is polled rather than driven by `timeupdate`
 *
 * `timeupdate` fires roughly four times a second, which is visibly jerky for a
 * playhead. An animation frame loop runs at the display's rate and stops when playback
 * stops, so it costs nothing while paused.
 */

export type RecordingPlayerProps = {
  /** Where the audio can be fetched from. */
  src: string;
  /**
   * Peaks for the waveform, or empty when none have been computed.
   *
   * Empty is the honest case today: nothing writes peaks yet, and a flat strip that
   * still seeks correctly is better than a fabricated shape a user would scrub to and
   * hear silence. See `getRecordingPeaks`.
   */
  peaks: readonly number[];
  /**
   * Which speaker each peak belongs to, `0` the agent and `1` the caller, in step with
   * `peaks`. When present the player draws the two in their own colours and a legend.
   */
  lanes?: readonly (0 | 1)[];
  /** The call's duration in seconds, for the scrubber before metadata loads. */
  durationSec: number;
};

/**
 * A flat waveform, for a recording whose peaks have not been computed.
 *
 * A low uniform level rather than zeros, so the strip reads as "a recording with no
 * waveform yet" instead of as silence. It must not look like real audio, which is why
 * it is flat rather than shaped.
 */
const FLAT_PEAKS = Array.from({ length: 120 }, () => 0.18);

/** The speeds the speed button cycles through, slowest first. */
const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

/** How far the skip buttons jump, in seconds. */
const SKIP_SECONDS = 10;

export function RecordingPlayer({ src, peaks, lanes, durationSec }: RecordingPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playback = useCallPlayback();
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speedIndex, setSpeedIndex] = useState(1);
  /**
   * The duration the audio itself reports, which is authoritative once it arrives.
   * `durationSec` from the call record is the carrier's billed duration and can differ
   * from the file by a second or two, and scrubbing against the wrong total puts the
   * playhead in the wrong place.
   */
  const [loadedDuration, setLoadedDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  // One place that moves the playhead and tells the transcript about it.
  const publish = useCallback(
    (seconds: number) => {
      setCurrentTime(seconds);
      playback?.setTime(seconds);
    },
    [playback],
  );

  // Follows the playhead at the display's frame rate while playing, and not at all
  // while paused.
  useEffect(() => {
    if (!playing) return;

    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const audio = audioRef.current;
      if (audio !== null) {
        publish(audio.currentTime);
      }
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [playing, publish]);

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (audio === null) return;
    // `play()` returns a promise that rejects when the browser blocks playback — an
    // autoplay policy, or a format it cannot decode. Unhandled it is an unhandled
    // rejection in the console and a button that silently does nothing.
    void audio.play().catch(() => {
      setFailed(true);
      setPlaying(false);
    });
  }, []);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (audio === null) return;
    if (audio.paused) {
      play();
    } else {
      audio.pause();
    }
  }, [play]);

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (audio === null) return;
      audio.currentTime = Math.max(seconds, 0);
      // Set here as well as in the frame loop, so a seek while paused moves the
      // playhead immediately rather than waiting for the next play.
      publish(audio.currentTime);
    },
    [publish],
  );

  // Lets a transcript turn drive this player. A turn's "play from here" means start
  // playing, not just move the marker, so the registered handler seeks and plays.
  useEffect(() => {
    if (playback === null) return;
    return playback.registerSeek((seconds) => {
      seek(seconds);
      play();
    });
  }, [playback, seek, play]);

  const cycleSpeed = useCallback(() => {
    const nextIndex = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(nextIndex);
    const audio = audioRef.current;
    const nextSpeed = SPEEDS[nextIndex];
    if (audio !== null && nextSpeed !== undefined) {
      audio.playbackRate = nextSpeed;
    }
  }, [speedIndex]);

  const duration = loadedDuration ?? durationSec;
  const speed = SPEEDS[speedIndex] ?? 1;

  if (failed) {
    return (
      // Deliberately does not guess at the cause. The fetch can fail because storage is
      // not configured, because the session expired mid-page, or because the browser
      // cannot decode the format — and naming the wrong one sends the reader looking in
      // the wrong place.
      <Text size="sm" tone="danger">
        This recording could not be played. The audio could not be fetched or decoded.
      </Text>
    );
  }

  return (
    <Stack gap="sm">
      <Row gap="sm" align="center" wrap>
        <IconButton
          icon={<Icon icon={playing ? PauseIcon : PlayIcon} size="sm" />}
          // The label changes with the state, because a button whose icon changes but
          // whose name does not leaves a screen reader user unsure which it is now.
          label={playing ? "Pause recording" : "Play recording"}
          variant="primary"
          round
          onClick={toggle}
        />
        <IconButton
          icon={<Icon icon={GoBackward10SecIcon} size="sm" />}
          label={`Back ${SKIP_SECONDS} seconds`}
          onClick={() => seek(currentTime - SKIP_SECONDS)}
        />
        <IconButton
          icon={<Icon icon={GoForward10SecIcon} size="sm" />}
          label={`Forward ${SKIP_SECONDS} seconds`}
          onClick={() => seek(Math.min(currentTime + SKIP_SECONDS, duration))}
        />
        {/*
          The position and the length, read out as one figure. The scrubber announces its
          own position to a screen reader, so this one is visual only.
        */}
        <Text as="span" size="data" mono aria-hidden="true">
          {formatDuration(Math.floor(currentTime))}
          <Text as="span" size="data" mono tone="subtle">
            {` / ${formatDuration(Math.round(duration))}`}
          </Text>
        </Text>
        <Row gap="md" align="center" wrap={false} className="ms-auto">
          {lanes === undefined ? null : (
            <Row gap="md" align="center" wrap={false}>
              <SeriesKey tone="voice">Agent</SeriesKey>
              <SeriesKey tone="neutral">Caller</SeriesKey>
            </Row>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={cycleSpeed}
            aria-label={`Playback speed ${speed} times. Press to change.`}
          >
            <Text as="span" size="sm" mono>
              {`${speed}×`}
            </Text>
          </Button>
          <ButtonLink
            href={src}
            download
            variant="ghost"
            size="sm"
            aria-label="Download recording"
            startIcon={<Icon icon={Download01Icon} />}
          >
            Download
          </ButtonLink>
        </Row>
      </Row>

      <WaveformScrubber
        peaks={peaks.length === 0 ? FLAT_PEAKS : peaks}
        {...(lanes === undefined ? {} : { lanes })}
        duration={duration}
        currentTime={currentTime}
        onSeek={seek}
        playing={playing}
        label="Recording position"
        className="min-w-0 grow"
      />

      {peaks.length === 0 ? (
        // Said plainly rather than left as a mystery. A flat strip with no
        // explanation reads as a broken waveform.
        <Text size="xxs" tone="subtle">
          The waveform is not available for this recording. Playback and seeking work.
        </Text>
      ) : lanes === undefined ? null : (
        // The strip is who was speaking, not how loud. Said once, under it, so nobody
        // scrubs to a tall bar expecting the loudest moment of the call.
        <Text size="xxs" tone="subtle">
          The strip shows who was speaking from the transcript, not how loud the audio was.
        </Text>
      )}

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
          publish(0);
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
