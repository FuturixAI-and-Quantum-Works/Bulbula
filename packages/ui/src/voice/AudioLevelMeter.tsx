"use client";

import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import type { BaseProps } from "../style-props";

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

const styles = stylex.create({
  root: {
    display: "flex",
    // Segments must never be squeezed by a neighbour in a call toolbar, or the
    // scale stops being a scale.
    flexShrink: 0,
    gap: space.xs,
  },

  horizontal: {
    flexDirection: "row",
    alignItems: "stretch",
    height: size.iconSm,
  },
  /**
   * Bottom-up, which is the only direction a vertical meter can run: every
   * hardware meter and every DAW puts loud at the top, and inverting that makes
   * the widget unreadable no matter how it is labelled.
   *
   * Fills its container's height rather than fixing one. A fixed height was the
   * original bug: dropped into a taller panel the meter stayed 48px tall and read
   * as a stray dash rather than a meter. `minHeight` keeps it usable when the
   * parent has no height of its own to give.
   */
  vertical: {
    flexDirection: "column-reverse",
    justifyContent: "flex-start",
    width: size.iconSm,
    height: "100%",
    minHeight: size.controlLg,
  },

  segment: {
    // Every segment takes an equal share, so the scale stays linear whatever
    // the count.
    flexGrow: 1,
    flexBasis: 0,
    borderRadius: radius.xs,
    backgroundColor: color.meterTrack,
    // Only the fill changes, so this is one property rather than `all`.
    transitionProperty: "background-color",
    transitionDuration: { default: duration.instant, [media.reducedMotion]: "0s" },
    transitionTimingFunction: easing.out,
  },

  litLow: { backgroundColor: color.meterLow },
  litMid: { backgroundColor: color.meterMid },
  litHigh: { backgroundColor: color.meterHigh },

  /**
   * The held peak. An outline rather than a fill, so it is distinguishable from
   * a lit segment even when it lands on one, and so it survives being the same
   * hue as the band it sits in.
   */
  peak: {
    outlineStyle: "solid",
    outlineWidth: border.thick,
    outlineColor: color.text,
    outlineOffset: `calc(-1 * ${border.thick})`,
  },
});

export type AudioLevelMeterOrientation = "horizontal" | "vertical";

const orientationStyles = {
  horizontal: styles.horizontal,
  vertical: styles.vertical,
} satisfies Record<AudioLevelMeterOrientation, stylex.StyleXStyles>;

/** Which color band a segment falls in, by its position on the scale. */
function bandStyle(fractionOfScale: number): stylex.StyleXStyles {
  if (fractionOfScale >= HIGH_BAND_START) return styles.litHigh;
  if (fractionOfScale >= MID_BAND_START) return styles.litMid;
  return styles.litLow;
}

export type AudioLevelMeterProps = Omit<BaseProps, "children"> & {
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
};

export function AudioLevelMeter({
  level,
  segments = 12,
  orientation = "horizontal",
  label = "Audio level",
  hidePeak = false,
  style,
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
      {...stylex.props(styles.root, orientationStyles[orientation], style)}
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
            {...stylex.props(
              styles.segment,
              isLit && bandStyle(fractionOfScale),
              index === peakIndex && styles.peak,
            )}
          />
        );
      })}
    </div>
  );
}
