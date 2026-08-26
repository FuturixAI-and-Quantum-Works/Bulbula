"use client";

import { useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { font, fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * A native `<input type="range">` restyled to match the rest of the form.
 *
 * Used throughout agent tuning: temperature, endpointing milliseconds, buffer
 * size. Native is the right base because the browser already gives arrow-key
 * stepping, Home/End, Page Up/Down, and the correct `slider` role announcing the
 * current value, all of which a div-and-pointer-handler version loses.
 *
 * The filled portion of the track is drawn with a gradient whose stop position
 * comes from a CSS custom property. React sets that one property, so dragging
 * repaints a background rather than remounting anything, and the fill cannot
 * disagree with the control's value.
 */

/**
 * Where the fill ends. Set as a dynamic style so the value can change per render,
 * and read by the track pseudo-elements below, which inherit it.
 */
const dynamic = stylex.create({
  progress: (percent: string) => ({
    "--voxai-slider-progress": percent,
  }),
});

/**
 * The track gradient. A hard stop rather than two position values, so the fill
 * has a crisp edge at the thumb instead of a one-pixel blend.
 */
const TRACK_FILL = `linear-gradient(to right, ${color.accent} var(--voxai-slider-progress), ${color.meterTrack} var(--voxai-slider-progress))`;
const TRACK_FILL_DISABLED = `linear-gradient(to right, ${color.borderStrong} var(--voxai-slider-progress), ${color.meterTrack} var(--voxai-slider-progress))`;

const styles = stylex.create({
  row: {
    display: "flex",
    alignItems: "center",
    gap: space.lg,
    minWidth: 0,
  },

  range: {
    appearance: "none",
    backgroundColor: "transparent",
    margin: 0,
    padding: 0,
    // Fills the row so the draggable area is the whole width, not the thumb.
    flexGrow: 1,
    minWidth: 0,
    // The control is only a few pixels of visible track, but a pointer needs the
    // full 44px to grab it, so the element's own box provides the target while
    // the track inside stays thin.
    height: size.touchTarget,
    cursor: {
      default: "pointer",
      ":disabled": "not-allowed",
    },

    outlineStyle: "none",

    // WebKit and Gecko expose the track and thumb as separate pseudo-elements
    // with no shared selector, so every rule below is written twice. There is no
    // way to avoid the duplication without giving up the native element.
    "::-webkit-slider-runnable-track": {
      height: size.sliderTrack,
      borderRadius: radius.full,
      backgroundImage: TRACK_FILL,
      backgroundRepeat: "no-repeat",
    },
    "::-moz-range-track": {
      height: size.sliderTrack,
      borderRadius: radius.full,
      backgroundImage: TRACK_FILL,
      backgroundRepeat: "no-repeat",
    },

    "::-webkit-slider-thumb": {
      appearance: "none",
      width: size.sliderThumb,
      height: size.sliderThumb,
      borderRadius: radius.full,
      backgroundColor: color.surface,
      borderStyle: "solid",
      borderWidth: border.thick,
      borderColor: color.accent,
      // WebKit aligns the thumb to the top of the track rather than centering
      // it, so it is pulled back by half the difference between the two heights.
      // Both come from the slider scale, so the offset stays correct if either
      // is retuned.
      marginTop: `calc((${size.sliderTrack} - ${size.sliderThumb}) / 2)`,
      transitionProperty: "border-color, box-shadow, scale",
      transitionDuration: duration.instant,
      transitionTimingFunction: easing.out,
    },
    // Gecko centers the thumb itself, so it needs no offset.
    "::-moz-range-thumb": {
      width: size.sliderThumb,
      height: size.sliderThumb,
      borderRadius: radius.full,
      backgroundColor: color.surface,
      borderStyle: "solid",
      borderWidth: border.thick,
      borderColor: color.accent,
      transitionProperty: "border-color, box-shadow, scale",
      transitionDuration: duration.instant,
      transitionTimingFunction: easing.out,
    },

    // The ring goes on the thumb rather than the whole 44px box, so focus points
    // at the part the arrow keys actually move.
    ":focus-visible::-webkit-slider-thumb": {
      boxShadow: `0 0 0 ${border.thick} ${color.focusRing}`,
    },
    ":focus-visible::-moz-range-thumb": {
      boxShadow: `0 0 0 ${border.thick} ${color.focusRing}`,
    },

    ":disabled::-webkit-slider-runnable-track": {
      backgroundImage: TRACK_FILL_DISABLED,
    },
    ":disabled::-moz-range-track": {
      backgroundImage: TRACK_FILL_DISABLED,
    },
    ":disabled::-webkit-slider-thumb": {
      borderColor: color.borderStrong,
      backgroundColor: color.bgSunken,
    },
    ":disabled::-moz-range-thumb": {
      borderColor: color.borderStrong,
      backgroundColor: color.bgSunken,
    },
  },

  readout: {
    // Never squeezed by the track, and never wrapped mid-number.
    flexShrink: 0,
    whiteSpace: "nowrap",
    // Tabular figures so the row does not shift as the number's digits change
    // width during a drag, which is the whole reason this is not the body font.
    fontVariantNumeric: "tabular-nums",
    fontFamily: font.sans,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.none,
    color: color.text,
    // A minimum width keeps the track's right edge still while the value grows
    // from one digit to three.
    minWidth: size.iconXl,
    textAlign: "end",
  },

  readoutDisabled: {
    color: color.textDisabled,
  },
});

/** Fraction of the way from `min` to `max`, as a CSS percentage. */
function progressPercent(value: number, min: number, max: number): string {
  // A zero-width range would divide by zero. An empty range has no meaningful
  // fill, so it reads as empty rather than as full.
  const span = max - min;
  const fraction = span === 0 ? 0 : (value - min) / span;
  const clamped = Math.min(Math.max(fraction, 0), 1);
  return `${clamped * 100}%`;
}

export type SliderProps = Omit<
  PolymorphicProps<"input">,
  "type" | "size" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step" | "children"
> & {
  /** Lowest selectable value. */
  min: number;
  /** Highest selectable value. */
  max: number;
  /** Granularity of a single arrow-key press. Defaults to 1. */
  step?: number;
  /** Current value, for a controlled slider. */
  value?: number;
  /** Starting value, for an uncontrolled slider. Defaults to `min`. */
  defaultValue?: number;
  /**
   * Called with the new number rather than the change event, since a slider's
   * value is the only thing a caller ever wants and reading it off the event
   * means parsing a string every time.
   */
  onChange?: (value: number) => void;
  /** Suffix for the readout, for example "ms", "s", or "%". */
  unit?: string;
  /**
   * Formats the readout. Use it where the raw number is not what the user thinks
   * in: rendering 1500 as "1.5s", or 0.7 as "70%".
   */
  formatValue?: (value: number) => string;
  /**
   * Shows the numeric readout beside the track. Defaults to true, because a
   * slider with no number is unusable for tuning a value that matters.
   */
  showValue?: boolean;
  /** Styles for the row holding the track and readout. `style` targets the input. */
  rowStyle?: PolymorphicProps<"div">["style"];
};

export function Slider({
  min,
  max,
  step = 1,
  value,
  defaultValue,
  onChange,
  unit,
  formatValue,
  showValue = true,
  disabled = false,
  style,
  rowStyle,
  ...rest
}: SliderProps) {
  // Mirrors the value for the fill and the readout without taking ownership of
  // it, so the component behaves correctly controlled or uncontrolled.
  const [internalValue, setInternalValue] = useState(() => defaultValue ?? min);
  const currentValue = value ?? internalValue;

  const readout =
    formatValue === undefined
      ? `${currentValue}${unit ?? ""}`
      : formatValue(currentValue);

  return (
    <div {...stylex.props(styles.row, rowStyle)}>
      <input
        {...rest}
        type="range"
        min={min}
        max={max}
        step={step}
        value={currentValue}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.valueAsNumber;
          setInternalValue(next);
          onChange?.(next);
        }}
        {...stylex.props(
          styles.range,
          dynamic.progress(progressPercent(currentValue, min, max)),
          style,
        )}
      />
      {showValue ? (
        // Hidden from assistive technology because the range input already
        // announces its own value, and a second copy would be read twice on
        // every arrow press.
        <span
          aria-hidden="true"
          {...stylex.props(styles.readout, disabled && styles.readoutDisabled)}
        >
          {readout}
        </span>
      ) : null}
    </div>
  );
}
