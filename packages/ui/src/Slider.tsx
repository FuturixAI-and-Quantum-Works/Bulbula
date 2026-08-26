"use client";

import { useState } from "react";
import { cn } from "./cn";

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
 * WebKit and Gecko expose the track and thumb as separate pseudo-elements with no
 * shared selector, so every rule is written twice. There is no way to avoid the
 * duplication without giving up the native element.
 *
 * The four track-fill classes are written out in full rather than composed from a
 * shared gradient constant. Tailwind's scanner extracts candidates from raw source
 * text, so an interpolated `[&::-webkit-slider-runnable-track]:${FILL}` is never
 * seen, emits no CSS, and leaves the slider with no fill at all. Verified against
 * the real scanner, which found every other class in this file and none of those.
 *
 * The gradient is a hard stop rather than two position values, so the fill has a
 * crisp edge at the thumb instead of a one-pixel blend. Its colors are the `:root`
 * semantic names, not the `--color-*` utility names: `theme.css` declares those
 * inside `@theme inline`, which emits utilities without re-declaring the
 * variables, so `var(--color-accent)` compiles and then resolves to nothing at
 * runtime. `var(--accent)` is the one that exists.
 */
const range = [
  "appearance-none bg-transparent m-0 p-0",
  // Fills the row so the draggable area is the whole width, not the thumb.
  "grow min-w-0",
  // The control is only a few pixels of visible track, but a pointer needs the
  // full 44px to grab it, so the element's own box provides the target while the
  // track inside stays thin.
  "h-touch",
  "cursor-pointer disabled:cursor-not-allowed",
  "outline-none",

  // Track.
  "[&::-webkit-slider-runnable-track]:h-slider-track [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:[background-repeat:no-repeat]",
  "[&::-webkit-slider-runnable-track]:[background-image:linear-gradient(to_right,var(--accent)_var(--voxai-slider-progress),var(--meter-track)_var(--voxai-slider-progress))]",
  "[&::-moz-range-track]:h-slider-track [&::-moz-range-track]:rounded-full [&::-moz-range-track]:[background-repeat:no-repeat]",
  "[&::-moz-range-track]:[background-image:linear-gradient(to_right,var(--accent)_var(--voxai-slider-progress),var(--meter-track)_var(--voxai-slider-progress))]",

  // Thumb. WebKit aligns it to the top of the track rather than centering it, so
  // it is pulled back by half the difference between the two heights: the track
  // is 0.375rem and the thumb 1.25rem, so the offset is -0.4375rem, which is
  // spacing step 1.75. A `calc()` over the two tokens would be self-maintaining,
  // but `--spacing-slider-*` is not declared at runtime for the same
  // `@theme inline` reason as the colors above.
  "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-slider-thumb",
  "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-surface",
  "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-accent",
  "[&::-webkit-slider-thumb]:-mt-1.75",
  "[&::-webkit-slider-thumb]:transition-[border-color,box-shadow]",
  "[&::-webkit-slider-thumb]:duration-instant [&::-webkit-slider-thumb]:ease-out",
  // Gecko centers the thumb itself, so it needs no offset.
  "[&::-moz-range-thumb]:size-slider-thumb",
  "[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-surface",
  "[&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-accent",
  "[&::-moz-range-thumb]:transition-[border-color,box-shadow]",
  "[&::-moz-range-thumb]:duration-instant [&::-moz-range-thumb]:ease-out",

  // The ring goes on the thumb rather than the whole 44px box, so focus points at
  // the part the arrow keys actually move. `ring` rather than `outline`, because
  // an outline on a slider thumb is not painted in WebKit.
  "focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-ring",
  "focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-ring",

  "disabled:[&::-webkit-slider-runnable-track]:[background-image:linear-gradient(to_right,var(--border-strong)_var(--voxai-slider-progress),var(--meter-track)_var(--voxai-slider-progress))]",
  "disabled:[&::-moz-range-track]:[background-image:linear-gradient(to_right,var(--border-strong)_var(--voxai-slider-progress),var(--meter-track)_var(--voxai-slider-progress))]",
  "disabled:[&::-webkit-slider-thumb]:border-border-strong",
  "disabled:[&::-webkit-slider-thumb]:bg-background-sunken",
  "disabled:[&::-moz-range-thumb]:border-border-strong",
  "disabled:[&::-moz-range-thumb]:bg-background-sunken",
].join(" ");

/**
 * The invalid state: a red thumb border and a red fill.
 *
 * Two channels rather than one, matching the thickened border the text inputs use,
 * so the state survives without color vision. A slider has no border to thicken,
 * so the fill carries the second signal.
 *
 * Written out in full per vendor prefix rather than composed from the base rules,
 * because Tailwind's scanner reads raw source text and a class assembled from a
 * variable emits no CSS at all. That trap already removed this component's entire
 * fill once. See AGENTS.md §3.
 */
const rangeInvalid = [
  "[&::-webkit-slider-runnable-track]:[background-image:linear-gradient(to_right,var(--danger)_var(--voxai-slider-progress),var(--meter-track)_var(--voxai-slider-progress))]",
  "[&::-moz-range-track]:[background-image:linear-gradient(to_right,var(--danger)_var(--voxai-slider-progress),var(--meter-track)_var(--voxai-slider-progress))]",
  "[&::-webkit-slider-thumb]:border-danger",
  "[&::-moz-range-thumb]:border-danger",
].join(" ");

/** Fraction of the way from `min` to `max`, as a CSS percentage. */
function progressPercent(value: number, min: number, max: number): string {
  // A zero-width range would divide by zero. An empty range has no meaningful
  // fill, so it reads as empty rather than as full.
  const span = max - min;
  const fraction = span === 0 ? 0 : (value - min) / span;
  const clamped = Math.min(Math.max(fraction, 0), 1);
  return `${clamped * 100}%`;
}

/**
 * Where the fill ends. A custom property rather than a class, because it changes
 * on every drag frame and a class per percentage would be a new rule each time.
 */
type ProgressStyle = React.CSSProperties & {
  "--voxai-slider-progress": string;
};

export type SliderProps = Omit<
  React.ComponentPropsWithRef<"input">,
  | "type"
  | "size"
  | "value"
  | "defaultValue"
  | "onChange"
  | "min"
  | "max"
  | "step"
  | "children"
  | "className"
  | "style"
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
  /**
   * Failed validation. Sets `aria-invalid` and turns the thumb and fill red.
   *
   * Present for the same reason every other control has it: `Field` spreads this
   * onto whatever control it wraps, and a prop the control does not declare lands
   * on the DOM node instead, where React rejects it as a non-boolean attribute.
   * A slider is rarely invalid on its own, but "rarely" is not "never" when the
   * value is a timeout a provider will refuse.
   */
  invalid?: boolean;
  /** Classes for the row holding the track and readout. `className` targets the input. */
  rowClassName?: string;
  className?: string;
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
  invalid = false,
  disabled = false,
  className,
  rowClassName,
  ...rest
}: SliderProps) {
  // Mirrors the value for the fill and the readout without taking ownership of
  // it, so the component behaves correctly controlled or uncontrolled.
  const [internalValue, setInternalValue] = useState(() => defaultValue ?? min);
  const currentValue = value ?? internalValue;

  const readout =
    formatValue === undefined ? `${currentValue}${unit ?? ""}` : formatValue(currentValue);

  const progressStyle: ProgressStyle = {
    "--voxai-slider-progress": progressPercent(currentValue, min, max),
  };

  return (
    <div className={cn("flex items-center gap-4 min-w-0", rowClassName)}>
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
        aria-invalid={invalid || undefined}
        style={progressStyle}
        className={cn(range, invalid && rangeInvalid, className)}
      />
      {showValue ? (
        // Hidden from assistive technology because the range input already
        // announces its own value, and a second copy would be read twice on
        // every arrow press.
        <span
          aria-hidden="true"
          className={cn(
            // Never squeezed by the track, and never wrapped mid-number. Tabular
            // figures so the row does not shift as the number's digits change
            // width during a drag, and a minimum width so the track's right edge
            // stays still as the value grows from one digit to three.
            "shrink-0 whitespace-nowrap tabular-nums font-sans text-sm leading-none",
            "min-w-8 text-end",
            disabled ? "text-disabled-foreground" : "text-foreground",
          )}
        >
          {readout}
        </span>
      ) : null}
    </div>
  );
}
