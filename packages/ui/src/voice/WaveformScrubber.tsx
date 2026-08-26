"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { Box } from "../Box";
import { Row } from "../Row";
import { Text } from "../Text";
import type { BaseProps } from "../style-props";

/**
 * The waveform of a finished recording, with a playhead the user can drag.
 *
 * Peaks are precomputed by the caller rather than decoded here. A five-minute
 * call is tens of megabytes of PCM, and decoding it in the browser to draw a
 * two-hundred-pixel graphic is work the ingest pipeline already did once.
 *
 * ## Why this is a slider and not a set of buttons
 *
 * Seeking is choosing a value in a continuous range, which is exactly what the
 * `slider` role describes, so a screen reader user gets arrow keys, Home, End,
 * and a spoken position for free rather than having to reverse-engineer a
 * custom widget. `aria-valuetext` carries a spoken duration because
 * `aria-valuenow` alone would announce "97", and nobody thinks in raw seconds.
 *
 * ## Why canvas and how it gets its colors
 *
 * A few hundred `<rect>` elements per recording is a DOM the browser has to
 * lay out and a list a screen reader has to skip; canvas is one node. But
 * canvas cannot read StyleX, since `fillStyle` needs a resolved color string.
 * So the tokens are declared as custom properties on the canvas in StyleX and
 * read back with `getComputedStyle`, which returns the theme-correct value the
 * cascade computed. The tokens stay the single source of truth.
 */

/**
 * Minimum drawn bar height in CSS pixels. A near-silent sample would otherwise
 * vanish, leaving gaps that read as corrupt audio rather than as a quiet
 * passage.
 */
const MIN_BAR_HEIGHT = 2;

/** Bar width and gap in CSS pixels, chosen so a bar stays visible at 1x. */
const BAR_WIDTH = 2;
const BAR_GAP = 1;

/** Seconds moved by an arrow key, and by Page Up / Page Down. */
const ARROW_STEP_SECONDS = 5;
const PAGE_STEP_SECONDS = 30;

const styles = stylex.create({
  root: {
    position: "relative",
    display: "block",
    width: "100%",
    // The whole strip is the drag target, so it needs the full touch height
    // even though the waveform itself is drawn thinner.
    minHeight: size.touchTarget,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    cursor: "pointer",
    touchAction: "none",
    borderRadius: radius.sm,
    outlineStyle: "none",

    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: border.thick,
      outlineColor: color.focusRing,
      outlineOffset: border.thick,
    },
  },

  canvas: {
    display: "block",
    width: "100%",
    height: size.controlLg,

    /** Read back by the drawing code. See the note above. */
    "--voxai-scrub-played": color.accent,
    "--voxai-scrub-unplayed": color.meterTrack,
  },

  /**
   * The playhead's carrier. Spans the full strip and is moved by a percentage
   * translate, which resolves against its own width and therefore against the
   * strip's. That is what lets the position be a transform, which composites,
   * rather than a `left`, which would relayout on every playback tick.
   */
  playheadTrack: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    pointerEvents: "none",
    transform: "translateX(var(--voxai-scrub-playhead))",
    willChange: "transform",
  },

  /** The visible line, pinned to its carrier's left edge. */
  playheadLine: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: border.thick,
    backgroundColor: color.accent,
    borderRadius: radius.full,
  },

  /**
   * While playing, the playhead's own movement is already continuous, so a
   * transition on top of it lags behind the audio. It is only smoothed for a
   * seek, where the jump would otherwise be instant and hard to follow.
   */
  playheadSeeking: {
    transitionProperty: "transform",
    transitionDuration: { default: duration.fast, [media.reducedMotion]: "0s" },
    transitionTimingFunction: easing.out,
  },

  timeRow: {
    paddingTop: space.xs,
  },
});

/**
 * The playhead's horizontal position as a fraction of the strip. A dynamic style
 * rather than an inline `style` object, so the value still passes through StyleX
 * and the only thing a caller can inject is this one number.
 *
 * A percentage translate resolves against the translated element's own width,
 * and the carrier spans the full strip, so this needs no container query and no
 * measured pixel width.
 */
const dynamic = stylex.create({
  playhead: (fraction: number) => ({
    "--voxai-scrub-playhead": `${fraction * 100}%`,
  }),
});

/** The two colors the drawing code needs, resolved to real color strings. */
type ScrubberPalette = {
  readonly played: string;
  readonly unplayed: string;
};

function readPalette(element: HTMLCanvasElement): ScrubberPalette | null {
  const computed = getComputedStyle(element);
  const played = computed.getPropertyValue("--voxai-scrub-played").trim();
  const unplayed = computed.getPropertyValue("--voxai-scrub-unplayed").trim();
  if (played === "" || unplayed === "") return null;
  return { played, unplayed };
}

/**
 * A duration as words, for `aria-valuetext`.
 *
 * Spelled out rather than "1:12", because a screen reader reads that as "one
 * colon twelve" or "one twelve" depending on the engine, and neither is a time.
 */
function spokenDuration(totalSeconds: number): string {
  const safe = Math.max(Math.round(totalSeconds), 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  const minutePart = minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const secondPart = seconds === 1 ? "1 second" : `${seconds} seconds`;
  if (minutes === 0) return secondPart;
  if (seconds === 0) return minutePart;
  return `${minutePart} ${secondPart}`;
}

/** A duration as a clock reading, for the visible labels. */
function clockDuration(totalSeconds: number): string {
  const safe = Math.max(Math.round(totalSeconds), 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export type WaveformScrubberProps = Omit<BaseProps, "children"> & {
  /**
   * Amplitude per slice of the recording, each 0 to 1, in order. Length sets the
   * resolution: more peaks than the strip has room for are averaged down.
   */
  peaks: readonly number[];
  /** Total length of the recording in seconds. */
  duration: number;
  /** Playback position in seconds. */
  currentTime: number;
  /** Called with the seconds the user seeked to. */
  onSeek: (seconds: number) => void;
  /** Whether audio is currently advancing, which suppresses playhead smoothing. */
  playing?: boolean;
  /**
   * The control's accessible name. Defaults to "Recording position", which is
   * right for a single player and wrong on a page with several.
   */
  label?: string;
  /** Hides the elapsed and total time labels below the waveform. */
  hideTimes?: boolean;
};

export function WaveformScrubber({
  peaks,
  duration: totalDuration,
  currentTime,
  onSeek,
  playing = false,
  label = "Recording position",
  hideTimes = false,
  style,
  ...rest
}: WaveformScrubberProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  /**
   * True while a pointer is down. The playhead follows the pointer rather than
   * `currentTime` during a drag, so it does not snap backwards on every frame
   * the player has not caught up with yet.
   */
  const [dragging, setDragging] = useState(false);
  const [dragFraction, setDragFraction] = useState(0);

  // A zero-length recording has no meaningful position, and dividing by it
  // would put the playhead at NaN.
  const safeDuration = totalDuration > 0 ? totalDuration : 0;
  const playedFraction =
    safeDuration === 0 ? 0 : Math.min(Math.max(currentTime / safeDuration, 0), 1);
  const shownFraction = dragging ? dragFraction : playedFraction;

  /**
   * Seeks from a clientX. Reads the box on each call rather than caching it,
   * because the strip can be inside a panel that scrolls mid-drag.
   */
  const seekFromClientX = useCallback(
    (clientX: number): number => {
      const root = rootRef.current;
      if (root === null || safeDuration === 0) return 0;
      const rect = root.getBoundingClientRect();
      if (rect.width === 0) return 0;
      const fraction = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
      return fraction;
    },
    [safeDuration],
  );

  // Drag is tracked on the window, not the element: a pointer that leaves the
  // strip mid-drag must keep seeking, and releasing outside it must still end
  // the drag rather than leaving the component stuck.
  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: PointerEvent) => {
      setDragFraction(seekFromClientX(event.clientX));
    };
    const handleUp = (event: PointerEvent) => {
      const fraction = seekFromClientX(event.clientX);
      setDragging(false);
      onSeek(fraction * safeDuration);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [dragging, seekFromClientX, onSeek, safeDuration]);

  // Draws the bars. Redraws on a peaks or progress change, not per frame: the
  // playhead moves as a transform, so playback alone needs no repaint.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;

    const context = canvas.getContext("2d");
    // Null when the browser cannot give a 2D context. The times and the slider
    // role still work, so there is nothing to recover.
    if (context === null) return;

    let cssWidth = 0;
    let cssHeight = 0;

    const draw = () => {
      const palette = readPalette(canvas);
      // Not laid out yet. The ResizeObserver will call back once it is.
      if (palette === null) return;

      const rect = canvas.getBoundingClientRect();
      cssWidth = rect.width;
      cssHeight = rect.height;
      if (cssWidth === 0 || cssHeight === 0) return;

      const ratio = window.devicePixelRatio;
      canvas.width = Math.ceil(cssWidth * ratio);
      canvas.height = Math.ceil(cssHeight * ratio);
      // Everything below is written in CSS pixels while rendering at the
      // display's real resolution, which is what keeps this sharp on retina.
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, cssWidth, cssHeight);

      const slotWidth = BAR_WIDTH + BAR_GAP;
      const barCount = Math.max(Math.floor(cssWidth / slotWidth), 1);
      // More peaks than bars: each bar averages its share, so the shape of the
      // recording survives instead of being sampled at arbitrary points.
      const peaksPerBar = peaks.length / barCount;
      const middle = cssHeight / 2;
      const playedUpTo = shownFraction * cssWidth;

      for (let index = 0; index < barCount; index += 1) {
        const from = Math.floor(index * peaksPerBar);
        const to = Math.max(Math.floor((index + 1) * peaksPerBar), from + 1);
        let total = 0;
        let counted = 0;
        for (let peakIndex = from; peakIndex < to; peakIndex += 1) {
          // `noUncheckedIndexedAccess`: the last bucket can round past the end.
          const peak = peaks[peakIndex];
          if (peak === undefined) continue;
          total += peak;
          counted += 1;
        }
        const level = counted === 0 ? 0 : Math.min(Math.max(total / counted, 0), 1);
        const halfHeight = Math.max((level * cssHeight) / 2, MIN_BAR_HEIGHT / 2);

        const left = index * slotWidth;
        // A bar is played once its own left edge is behind the playhead, so the
        // boundary lands on a bar edge rather than cutting one in half.
        context.fillStyle = left < playedUpTo ? palette.played : palette.unplayed;
        context.beginPath();
        context.roundRect(
          left,
          middle - halfHeight,
          BAR_WIDTH,
          halfHeight * 2,
          Math.min(BAR_WIDTH / 2, halfHeight),
        );
        context.fill();
      }
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [peaks, shownFraction]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (safeDuration === 0) return;

    const seekBy = (deltaSeconds: number) => {
      event.preventDefault();
      const next = Math.min(Math.max(currentTime + deltaSeconds, 0), safeDuration);
      onSeek(next);
    };

    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        seekBy(ARROW_STEP_SECONDS);
        return;
      case "ArrowLeft":
      case "ArrowDown":
        seekBy(-ARROW_STEP_SECONDS);
        return;
      case "PageUp":
        seekBy(PAGE_STEP_SECONDS);
        return;
      case "PageDown":
        seekBy(-PAGE_STEP_SECONDS);
        return;
      case "Home":
        event.preventDefault();
        onSeek(0);
        return;
      case "End":
        event.preventDefault();
        onSeek(safeDuration);
        return;
      default:
        return;
    }
  };

  const positionSeconds = shownFraction * safeDuration;

  return (
    <Box style={style}>
      <div
        {...rest}
        ref={rootRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={Math.round(positionSeconds)}
        // The whole reason this is spelled out: "97" is not a position, and
        // "1:37" is read as a number by most engines.
        aria-valuetext={`${spokenDuration(positionSeconds)} of ${spokenDuration(safeDuration)}`}
        aria-orientation="horizontal"
        onKeyDown={handleKeyDown}
        onPointerDown={(event) => {
          // Only the primary button starts a drag; a right-click should open a
          // context menu rather than seek.
          if (event.button !== 0) return;
          const fraction = seekFromClientX(event.clientX);
          setDragFraction(fraction);
          setDragging(true);
          // Focus follows the pointer so the arrow keys work straight after a
          // click, which is how anyone scrubbing to a precise moment works.
          event.currentTarget.focus();
          onSeek(fraction * safeDuration);
        }}
        {...stylex.props(styles.root)}
      >
        {/*
          Decorative: the waveform's shape carries no information a screen
          reader can use, and the slider above already announces the position.
        */}
        <canvas aria-hidden="true" ref={canvasRef} {...stylex.props(styles.canvas)} />
        <span
          aria-hidden="true"
          {...stylex.props(
            styles.playheadTrack,
            !playing && !dragging && styles.playheadSeeking,
            dynamic.playhead(shownFraction),
          )}
        >
          <span {...stylex.props(styles.playheadLine)} />
        </span>
      </div>

      {hideTimes ? null : (
        // Hidden from assistive technology because `aria-valuetext` above
        // already announces both numbers, and a screen reader user does not
        // need to hear the position twice per keypress.
        <Row aria-hidden="true" gap="sm" justify="between" wrap={false} style={styles.timeRow}>
          <Text as="span" size="xs" tone="muted" tabular>
            {clockDuration(positionSeconds)}
          </Text>
          <Text as="span" size="xs" tone="muted" tabular>
            {clockDuration(safeDuration)}
          </Text>
        </Row>
      )}
    </Box>
  );
}
