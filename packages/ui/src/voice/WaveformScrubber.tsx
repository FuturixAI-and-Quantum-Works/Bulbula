"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Box } from "../Box";
import { Row } from "../Row";
import { Text } from "../Text";
import { cn } from "../cn";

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
 * canvas cannot read a Tailwind class, since `fillStyle` needs a resolved color
 * string set from JavaScript that never touches the cascade. So the tokens are
 * declared as custom properties on the canvas and read back with
 * `getComputedStyle`, which returns the theme-correct value the cascade already
 * computed. `theme.css` stays the single source of truth.
 *
 * Those properties reference `var(--accent)`, not `var(--color-accent)`.
 * `theme.css` declares the `--color-*` names inside `@theme inline`, which emits
 * Tailwind utilities *without* re-declaring the variables, so
 * `var(--color-accent)` compiles and then resolves to nothing at runtime — the
 * palette would read as unresolved and the waveform would never draw. The
 * `:root` semantic names are the ones that exist. Same trap as the gradient
 * fills in `Slider.tsx`.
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

/** Seconds moved by an arrow key, and how many arrow steps a Page Up / Page Down moves. */
const ARROW_STEP_SECONDS = 5;
const PAGE_STEP_MULTIPLE = 6;

/**
 * The playhead's horizontal position, as a custom property.
 *
 * A helper rather than an inline object because `React.CSSProperties` has no
 * index signature for custom properties, so every call site would need its own
 * assertion. One justified assertion here beats several unjustified ones.
 *
 * A percentage translate resolves against the translated element's own width, and
 * the carrier spans the full strip, so this needs no container query and no
 * measured pixel width.
 */
function playheadVars(fraction: number): React.CSSProperties {
  // SAFETY: the value is a percentage computed from a clamped fraction, and a CSS
  // custom property accepts any value. The assertion only widens the key type,
  // which `CSSProperties` declines to model for custom properties.
  return { "--voxai-scrub-playhead": `${fraction * 100}%` } as React.CSSProperties;
}

/** The two colors the drawing code needs, resolved to real color strings. */
type ScrubberPalette = {
  readonly played: string;
  readonly unplayed: string;
  /** The second lane, for a bar that belongs to the other speaker. */
  readonly otherPlayed: string;
  readonly otherUnplayed: string;
};

function readPalette(element: HTMLCanvasElement): ScrubberPalette | null {
  const computed = getComputedStyle(element);
  const played = computed.getPropertyValue("--voxai-scrub-played").trim();
  const unplayed = computed.getPropertyValue("--voxai-scrub-unplayed").trim();
  const otherPlayed = computed.getPropertyValue("--voxai-scrub-other-played").trim();
  const otherUnplayed = computed.getPropertyValue("--voxai-scrub-other-unplayed").trim();
  if (played === "" || unplayed === "" || otherPlayed === "" || otherUnplayed === "") return null;
  return { played, unplayed, otherPlayed, otherUnplayed };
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

export type WaveformScrubberProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "style" | "children" | "role" | "aria-label" | "onKeyDown" | "onPointerDown"
> & {
  /**
   * Amplitude per slice of the recording, each 0 to 1, in order. Length sets the
   * resolution: more peaks than the strip has room for are averaged down.
   */
  peaks: readonly number[];
  /**
   * Which of two speakers each peak belongs to, `0` for the first (drawn in the voice
   * color) and `1` for the second (drawn in grey), in step with `peaks`. Omit it for a
   * single-color strip. The caller says what the two lanes mean, in a legend beside it.
   */
  lanes?: readonly (0 | 1)[];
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
  /**
   * Seconds an arrow key moves, with Page Up and Page Down moving six times that.
   * Defaults to 5, which suits a recording of minutes and overshoots a clip of seconds.
   */
  stepSeconds?: number;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function WaveformScrubber({
  peaks,
  lanes,
  duration: totalDuration,
  currentTime,
  onSeek,
  playing = false,
  label = "Recording position",
  hideTimes = false,
  stepSeconds = ARROW_STEP_SECONDS,
  className,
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
        // The speaker of the loudest peak in the bar, so a bar that straddles a
        // change of speaker takes the colour of whoever was louder.
        let loudest = -1;
        let lane: 0 | 1 = 0;
        for (let peakIndex = from; peakIndex < to; peakIndex += 1) {
          // `noUncheckedIndexedAccess`: the last bucket can round past the end.
          const peak = peaks[peakIndex];
          if (peak === undefined) continue;
          total += peak;
          counted += 1;
          if (peak > loudest) {
            loudest = peak;
            lane = lanes?.[peakIndex] ?? 0;
          }
        }
        const level = counted === 0 ? 0 : Math.min(Math.max(total / counted, 0), 1);
        const halfHeight = Math.max((level * cssHeight) / 2, MIN_BAR_HEIGHT / 2);

        const left = index * slotWidth;
        // A bar is played once its own left edge is behind the playhead, so the
        // boundary lands on a bar edge rather than cutting one in half.
        const isPlayed = left < playedUpTo;
        context.fillStyle =
          lane === 1
            ? isPlayed
              ? palette.otherPlayed
              : palette.otherUnplayed
            : isPlayed
              ? palette.played
              : palette.unplayed;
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
  }, [peaks, lanes, shownFraction]);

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
        seekBy(stepSeconds);
        return;
      case "ArrowLeft":
      case "ArrowDown":
        seekBy(-stepSeconds);
        return;
      case "PageUp":
        seekBy(stepSeconds * PAGE_STEP_MULTIPLE);
        return;
      case "PageDown":
        seekBy(-stepSeconds * PAGE_STEP_MULTIPLE);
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

  // `cn(className)` rather than `className` directly: under
  // `exactOptionalPropertyTypes` an explicit `string | undefined` is not
  // assignable to `className?: string`, and `cn` always returns a string.
  return (
    <Box className={cn(className)}>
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
        className={cn(
          // A track: the meter fill inside a hairline edge, so the strip reads as one
          // control even where the recording is quiet and the bars are short.
          "relative block w-full rounded-md border border-border-default bg-meter-track",
          // The whole strip is the drag target, so it needs the full touch
          // height even though the waveform itself is drawn thinner.
          "min-h-touch",
          // Clips the playhead's carrier, which is deliberately as wide as the
          // strip and then translated by a percentage of its own width — so at
          // any position past the start its right edge sits outside the strip.
          // Without this it widens the page's scroll area as playback advances,
          // which shows up as the whole document scrolling sideways rather than
          // as anything wrong with the scrubber. Measured at 89px of overflow on
          // a 1422px viewport before this line existed.
          "overflow-hidden",
          "p-0 cursor-pointer touch-none",
          "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        )}
      >
        {/*
          Decorative: the waveform's shape carries no information a screen
          reader can use, and the slider above already announces the position.
        */}
        <canvas
          aria-hidden="true"
          ref={canvasRef}
          className={cn(
            "block w-full h-control-lg",
            // Read back by the drawing code. See the note at the top of the file
            // for why these are the `:root` names rather than the `--color-*`
            // ones. Played is saffron, the voice color; unplayed is the control
            // border, the lightest step that still shows against the track.
            "[--voxai-scrub-played:var(--voice)] [--voxai-scrub-unplayed:var(--border-strong)]",
            // The second lane: the person on the line. Heard is the control border,
            // not yet heard is the hairline.
            "[--voxai-scrub-other-played:var(--muted-foreground)] [--voxai-scrub-other-unplayed:var(--border)]",
            // With two lanes the first one is still the agent before it is heard, so it
            // carries a tint of its own colour: a legend that says "saffron" has to be true
            // of the bars before the playhead reaches them, not only after.
            lanes !== undefined && "[--voxai-scrub-unplayed:var(--voice-border)]",
          )}
        />
        <span
          aria-hidden="true"
          className={cn(
            // The playhead's carrier. Spans the full strip and is moved by a
            // percentage translate, which resolves against its own width and
            // therefore against the strip's. That is what lets the position be a
            // transform, which composites, rather than a `left`, which would
            // relayout on every playback tick.
            "absolute inset-0 pointer-events-none will-change-transform",
            "translate-x-(--voxai-scrub-playhead)",
            // While playing, the playhead's own movement is already continuous,
            // so a transition on top of it lags behind the audio. It is only
            // smoothed for a seek, where the jump would otherwise be instant and
            // hard to follow.
            !playing &&
              !dragging &&
              "transition-[transform] duration-fast ease-out motion-reduce:transition-none",
          )}
          style={playheadVars(shownFraction)}
        >
          {/* The visible line, pinned to its carrier's left edge. */}
          <span className="absolute top-0 bottom-0 left-0 w-0.5 rounded-full bg-voice" />
        </span>
      </div>

      {hideTimes ? null : (
        // Hidden from assistive technology because `aria-valuetext` above
        // already announces both numbers, and a screen reader user does not
        // need to hear the position twice per keypress.
        <Row aria-hidden="true" gap="sm" justify="between" wrap={false} className="pt-1">
          <Text as="span" size="xs" tone="subtle" mono>
            {clockDuration(positionSeconds)}
          </Text>
          <Text as="span" size="xs" tone="subtle" mono>
            {clockDuration(safeDuration)}
          </Text>
        </Row>
      )}
    </Box>
  );
}
