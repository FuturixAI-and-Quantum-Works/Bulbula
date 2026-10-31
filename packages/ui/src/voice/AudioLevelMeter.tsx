"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "../cn";

/**
 * A segmented level meter for monitoring a live call's audio.
 *
 * Segments rather than a continuous bar, because the job here is judging
 * whether a level is *right*, not reading an exact number: discrete steps make
 * "two thirds up" legible at a glance, where a smooth gradient does not. The
 * three color bands come from the meter tokens, so a segment's color says which
 * band it is in without the user reading a scale.
 *
 * The peak-hold indicator is the reason a meter is useful at all. Speech peaks
 * last a few milliseconds, far too short to see, so the loudest recent sample
 * is held and then allowed to fall. Without it a caller cannot tell a level
 * that is occasionally clipping from one that is merely loud.
 *
 * This one draws in the DOM rather than on a canvas: a dozen spans is a cheap
 * enough tree, and it means the bands are plain Tailwind utilities with no
 * palette bridge to maintain.
 */

/**
 * How fast the held peak falls, in level units per second.
 *
 * Slow enough that a peak is visible for most of a second, fast enough that the
 * meter tracks a speaker getting quieter rather than staying stuck near the top.
 */
const PEAK_DECAY_PER_SECOND = 0.6;

/**
 * Where the color bands change, as a fraction of full scale.
 *
 * Set for speech rather than music: a call wants to sit in the upper part of the
 * green band, so mid starts high enough that normal speech does not look like a
 * warning, and high starts where a telephony codec begins to distort.
 */
const MID_BAND_START = 0.6;
const HIGH_BAND_START = 0.85;

/** Below this the meter reads as silence and no segment lights. */
const SILENCE_FLOOR = 0.02;

export type AudioLevelMeterOrientation = "horizontal" | "vertical";

/**
 * Per-orientation layout.
 *
 * Vertical runs bottom-up, which is the only direction a vertical meter can run:
 * every hardware meter and every DAW puts loud at the top, and inverting that
 * makes the widget unreadable no matter how it is labelled.
 *
 * Vertical fills its container's height rather than fixing one. A fixed height
 * was the original bug: dropped into a taller panel the meter stayed 48px tall
 * and read as a stray dash rather than a meter. `min-h-control-lg` keeps it
 * usable when the parent has no height of its own to give.
 */
const orientationClass = {
  horizontal: "flex-row items-stretch h-4",
  vertical: "flex-col-reverse justify-start w-4 h-full min-h-control-lg",
} satisfies Record<AudioLevelMeterOrientation, string>;

/**
 * Which color band a segment falls in, by its position on the scale.
 *
 * The thresholds are compared against the segment's own step rather than the
 * current level, which is what keeps the bands fixed marks on a scale instead of
 * recoloring the whole meter as it fills.
 */
function bandClass(fractionOfScale: number): string {
  if (fractionOfScale >= HIGH_BAND_START) return "bg-meter-high";
  if (fractionOfScale >= MID_BAND_START) return "bg-meter-mid";
  return "bg-meter-low";
}

export type AudioLevelMeterProps = Omit<
  React.HTMLAttributes<HTMLElement>,
  "className" | "style" | "children" | "role" | "aria-label"
> & {
  /** Current amplitude, 0 to 1. Values outside the range are clamped. */
  level: number;
  /** How many discrete steps the scale has. Defaults to 12. */
  segments?: number;
  /** Defaults to `horizontal`. */
  orientation?: AudioLevelMeterOrientation;
  /**
   * What is being monitored, announced to assistive technology. A meter is a
   * picture, so this is the only description that exists. Defaults to
   * "Audio level".
   */
  label?: string;
  /** Turns off the peak-hold marker, for a meter used purely as a level readout. */
  hidePeak?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function AudioLevelMeter({
  level,
  segments = 12,
  orientation = "horizontal",
  label = "Audio level",
  hidePeak = false,
  className,
  ...rest
}: AudioLevelMeterProps) {
  // A caller reading an analyser can hand over a value outside the range on the
  // first frame or after a clipped sample.
  const clamped = Math.min(Math.max(level, 0), 1);

  const [peak, setPeak] = useState(0);

  /**
   * The live level and peak, for the decay loop. Refs rather than state, because
   * the loop must read the newest value without being restarted, and restarting
   * it on every level change would mean a fresh rAF sixty times a second.
   */
  const levelRef = useRef(clamped);
  levelRef.current = clamped;
  const peakRef = useRef(0);

  // A new peak takes effect immediately; only the fall is animated. Doing this
  // during render rather than in the loop means a peak is never a frame late.
  if (clamped > peakRef.current) {
    peakRef.current = clamped;
  }

  useEffect(() => {
    if (hidePeak) return;

    let frame = 0;
    let previousTimestamp: number | null = null;

    const decay = (timestamp: number) => {
      frame = requestAnimationFrame(decay);

      // Elapsed time rather than a per-frame constant, so the peak falls at the
      // same rate on a 60Hz and a 120Hz display, and does not jump after the
      // tab has been backgrounded.
      const elapsedSeconds =
        previousTimestamp === null ? 0 : (timestamp - previousTimestamp) / 1000;
      previousTimestamp = timestamp;

      const decayed = Math.max(peakRef.current - PEAK_DECAY_PER_SECOND * elapsedSeconds, 0);
      // The peak can never be below the current level, or the marker would sit
      // inside the lit region and read as a scale mark rather than a peak.
      peakRef.current = Math.max(decayed, levelRef.current);

      // Only re-render when the marker would actually move to a different
      // segment, rather than on every frame.
      setPeak((previous) =>
        Math.floor(previous * segments) === Math.floor(peakRef.current * segments)
          ? previous
          : peakRef.current,
      );
    };

    frame = requestAnimationFrame(decay);
    return () => cancelAnimationFrame(frame);
  }, [hidePeak, segments]);

  // A segment lights when the level has reached its lower edge, so the first
  // segment lights as soon as there is any signal at all.
  const litCount = clamped < SILENCE_FLOOR ? 0 : Math.ceil(clamped * segments);
  const peakIndex = hidePeak || peak < SILENCE_FLOOR ? -1 : Math.ceil(peak * segments) - 1;

  return (
    <div
      {...rest}
      // `meter` is the exact role, and the value attributes let a screen reader
      // announce the level as a percentage rather than as nothing at all.
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={clamped}
      aria-valuetext={`${Math.round(clamped * 100)} percent`}
      className={cn(
        // Segments must never be squeezed by a neighbour in a call toolbar, or
        // the scale stops being a scale.
        "flex shrink-0 gap-1",
        orientationClass[orientation],
        className,
      )}
    >
      {Array.from({ length: segments }, (_unused, index) => {
        const isLit = index < litCount;
        // Position of this segment's own step on the scale, which is what
        // decides its band. Using the level instead would make every lit segment
        // the same color and throw away the band information.
        const fractionOfScale = (index + 1) / segments;
        return (
          <span
            key={index}
            className={cn(
              // Every segment takes an equal share, so the scale stays linear
              // whatever the count.
              "grow basis-0 rounded-xs border bg-meter-track",
              // An unlit segment is a track cell with a hairline edge. A lit one
              // drops the edge so its fill runs to the corner.
              isLit ? "border-transparent" : "border-border-default",
              // Only the fill and its edge change, so these are two properties
              // rather than `all`.
              "transition-[background-color,border-color] duration-instant ease-out motion-reduce:transition-none",
              isLit && bandClass(fractionOfScale),
              // The held peak. An outline rather than a fill, so it is
              // distinguishable from a lit segment even when it lands on one,
              // and so it survives being the same hue as the band it sits in.
              // Inset, because an outline drawn outside a 4px-wide segment
              // overlaps its neighbours and reads as two marks.
              index === peakIndex && "outline-2 -outline-offset-2 outline-foreground",
            )}
          />
        );
      })}
    </div>
  );
}
