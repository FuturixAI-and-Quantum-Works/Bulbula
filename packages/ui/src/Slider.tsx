"use client";

import { useState } from "react";
import { cn } from "./cn";
import { Input } from "./Input";
import { Text } from "./Text";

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
  "[&::-webkit-slider-runnable-track]:h-slider-track [&::-webkit-slider-runnable-track]:rounded-pill [&::-webkit-slider-runnable-track]:[background-repeat:no-repeat]",
  "[&::-webkit-slider-runnable-track]:[background-image:linear-gradient(to_right,var(--accent)_var(--voxai-slider-progress),var(--surface-active)_var(--voxai-slider-progress))]",
  "[&::-moz-range-track]:h-slider-track [&::-moz-range-track]:rounded-pill [&::-moz-range-track]:[background-repeat:no-repeat]",
  "[&::-moz-range-track]:[background-image:linear-gradient(to_right,var(--accent)_var(--voxai-slider-progress),var(--surface-active)_var(--voxai-slider-progress))]",

  // Thumb. WebKit aligns it to the top of the track rather than centering it, so
  // it is pulled back by half the difference between the two heights: the track
  // is 0.375rem and the thumb 1.25rem, so the offset is -0.4375rem, which is
  // spacing step 1.75. A `calc()` over the two tokens would be self-maintaining,
  // but `--spacing-slider-*` is not declared at runtime for the same
  // `@theme inline` reason as the colors above.
  "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-slider-thumb",
  "[&::-webkit-slider-thumb]:rounded-pill [&::-webkit-slider-thumb]:bg-surface [&::-webkit-slider-thumb]:shadow-sm",
  "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-accent",
  "[&::-webkit-slider-thumb]:-mt-1.75",
  "[&::-webkit-slider-thumb]:transition-[border-color,box-shadow]",
  "[&::-webkit-slider-thumb]:duration-instant [&::-webkit-slider-thumb]:ease-out",
  // Gecko centers the thumb itself, so it needs no offset.
  "[&::-moz-range-thumb]:size-slider-thumb",
  "[&::-moz-range-thumb]:rounded-pill [&::-moz-range-thumb]:bg-surface [&::-moz-range-thumb]:shadow-sm",
  "[&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-accent",
  "[&::-moz-range-thumb]:transition-[border-color,box-shadow]",
  "[&::-moz-range-thumb]:duration-instant [&::-moz-range-thumb]:ease-out",

  // The ring goes on the thumb rather than the whole 44px box, so focus points at
  // the part the arrow keys actually move. `ring` rather than `outline`, because
  // an outline on a slider thumb is not painted in WebKit.
  "focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-ring",
  "focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-ring",

  "disabled:[&::-webkit-slider-runnable-track]:[background-image:linear-gradient(to_right,var(--border-strong)_var(--voxai-slider-progress),var(--surface-active)_var(--voxai-slider-progress))]",
  "disabled:[&::-moz-range-track]:[background-image:linear-gradient(to_right,var(--border-strong)_var(--voxai-slider-progress),var(--surface-active)_var(--voxai-slider-progress))]",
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
  "[&::-webkit-slider-runnable-track]:[background-image:linear-gradient(to_right,var(--danger)_var(--voxai-slider-progress),var(--surface-active)_var(--voxai-slider-progress))]",
  "[&::-moz-range-track]:[background-image:linear-gradient(to_right,var(--danger)_var(--voxai-slider-progress),var(--surface-active)_var(--voxai-slider-progress))]",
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
   * Shows the paired numeric input beside the track. Defaults to true, because a
   * slider alone cannot hit an exact value such as 220 characters or 15 seconds,
   * and a number with no way to type it is unusable for tuning.
   *
   * The input edits the raw value. Where `formatValue` or `unit` turns it into
   * something else ("1.5s"), that reads inside the box after the number.
   */
  showValue?: boolean;
  /** The numeric input's accessible name. Defaults to the slider's own `aria-label`, then "Value". */
  inputLabel?: string;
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
  inputLabel,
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
  // What is in the number box while the user is typing. `null` means "show the
  // real value". A separate string because "" and "1." are not numbers yet, and
  // forcing them to one on every keystroke makes the field impossible to edit.
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (next: number) => {
    setInternalValue(next);
    onChange?.(next);
  };

  /** Clamps into range and snaps to the step, so the box can never hold an unreachable value. */
  const settle = (raw: number): number => {
    const clamped = Math.min(Math.max(raw, min), max);
    const snapped = Math.round((clamped - min) / step) * step + min;
    // Float noise: 0.1 + 0.2 style results would otherwise leak into the value.
    const decimals = (String(step).split(".")[1] ?? "").length;
    return Math.min(Number(snapped.toFixed(decimals)), max);
  };

  const hint = formatValue === undefined ? unit : formatValue(currentValue);
  // Repeating the number beside itself adds nothing.
  const adornment = hint === undefined || hint === String(currentValue) ? undefined : hint;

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
          setDraft(null);
          commit(event.target.valueAsNumber);
        }}
        aria-invalid={invalid || undefined}
        style={progressStyle}
        className={cn(range, invalid && rangeInvalid, className)}
      />
      {showValue ? (
        <Input
          type="number"
          size="sm"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          invalid={invalid}
          aria-label={inputLabel ?? rest["aria-label"] ?? "Value"}
          value={draft ?? String(currentValue)}
          onChange={(event) => {
            setDraft(event.target.value);
            // Live-update the track while the typed text is a complete in-range
            // number; anything else waits for blur to be settled.
            const typed = event.target.valueAsNumber;
            if (Number.isFinite(typed) && typed >= min && typed <= max) commit(typed);
          }}
          onBlur={() => {
            if (draft === null) return;
            const typed = Number(draft);
            if (draft.trim() !== "" && Number.isFinite(typed)) commit(settle(typed));
            setDraft(null);
          }}
          onKeyDown={(event) => {
            // Enter inside a form would submit it with the half-typed value.
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          endAdornment={
            adornment === undefined ? undefined : (
              <Text as="span" size="xs" tone="muted" className="whitespace-nowrap">
                {adornment}
              </Text>
            )
          }
          // Fixed width so every slider in a stack ends at the same edge, and wide
          // enough for a four-digit value and a short unit.
          wrapperClassName="w-36 shrink-0"
          className="tabular-nums text-end"
        />
      ) : null}
    </div>
  );
}
