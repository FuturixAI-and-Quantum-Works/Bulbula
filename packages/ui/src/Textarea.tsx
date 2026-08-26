"use client";

import { useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { font, fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * The only primitive that renders a `<textarea>`. Used for agent prompts and
 * system messages, which are the longest text in the product.
 *
 * Auto-grow is deliberately not supported. It requires measuring on every
 * keystroke, and for a multi-thousand-word system prompt the honest answer is a
 * scrollable box with a resize handle rather than a field that grows past the
 * viewport.
 */

const styles = stylex.create({
  wrapper: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },

  field: {
    appearance: "none",
    display: "block",
    width: "100%",
    boxSizing: "border-box",

    backgroundColor: {
      default: color.surface,
      ":disabled": color.bgSunken,
    },

    borderRadius: radius.md,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: {
      default: color.border,
      ":hover:not(:focus):not(:disabled)": color.borderStrong,
      ":focus": color.focusRing,
    },

    padding: space.md,

    fontFamily: font.sans,
    // Prose, unlike a single-line control, needs a reading line height.
    lineHeight: lineHeight.normal,
    color: {
      default: color.text,
      ":disabled": color.textDisabled,
    },

    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: border.thin,

    transitionProperty: "border-color, background-color",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    "::placeholder": {
      color: color.textSubtle,
    },

    ":disabled": {
      cursor: "not-allowed",
      WebkitTextFillColor: color.textDisabled,
    },
  },

  sizeSm: { fontSize: fontSize.sm, borderRadius: radius.sm },
  sizeMd: { fontSize: fontSize.md },
  sizeLg: { fontSize: fontSize.lg },

  invalid: {
    borderColor: color.dangerBorder,
    // Width as well as color, so the state is not carried by hue alone.
    borderWidth: border.thick,
  },

  resizeNone: { resize: "none" },
  // Horizontal resize is never offered: widening a textarea past its column
  // breaks the form's layout, and no user wants that.
  resizeVertical: { resize: "vertical" },

  counter: {
    // Right-aligned under the field, where it reads as metadata about the box
    // above rather than as a label for something below.
    alignSelf: "flex-end",
    marginBlockStart: space.xs,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.none,
    color: color.textMuted,
    // Tabular figures so the count does not jitter the layout as digits change
    // width while typing.
    fontVariantNumeric: "tabular-nums",
  },

  counterAtLimit: {
    // The user has hit the ceiling, which is worth more than muted grey.
    color: color.dangerText,
  },
});

export type TextareaSize = "sm" | "md" | "lg";
export type TextareaResize = "none" | "vertical";

const sizeStyles = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
} satisfies Record<TextareaSize, stylex.StyleXStyles>;

const resizeStyles = {
  none: styles.resizeNone,
  vertical: styles.resizeVertical,
} satisfies Record<TextareaResize, stylex.StyleXStyles>;

/** Length of the initial value, for seeding the character count. */
function initialLength(
  value: string | readonly string[] | number | undefined,
  defaultValue: string | readonly string[] | number | undefined,
): number {
  const initial = value ?? defaultValue;
  return initial === undefined ? 0 : String(initial).length;
}

export type TextareaProps = Omit<PolymorphicProps<"textarea">, "rows"> & {
  /** Font size from the control scale. Defaults to `md`. */
  size?: TextareaSize;
  /** Failed validation. Sets `aria-invalid` and thickens the border. */
  invalid?: boolean;
  /** Visible height in lines. Defaults to 3, enough to show context while typing. */
  rows?: number;
  /** Whether the user may drag the box taller. Defaults to `vertical`. */
  resize?: TextareaResize;
  /**
   * Caps the value's length and shows a live character count. Omit for no limit
   * and no counter, which is the right choice for a system prompt.
   */
  maxLength?: number;
  /**
   * Styles for the outer column that holds the field and its counter, for width
   * and placement. `style` targets the textarea itself.
   */
  wrapperStyle?: PolymorphicProps<"div">["style"];
};

export function Textarea({
  size: controlSize = "md",
  invalid = false,
  rows = 3,
  resize = "vertical",
  maxLength,
  disabled = false,
  value,
  defaultValue,
  onChange,
  style,
  wrapperStyle,
  ...rest
}: TextareaProps) {
  // Mirrors the value's length rather than owning the value. A controlled
  // caller keeps ownership of the text; this only tracks what to display in the
  // counter, so the component works both controlled and uncontrolled.
  const [length, setLength] = useState(() => initialLength(value, defaultValue));

  const characterCount = value === undefined ? length : String(value).length;

  return (
    <div {...stylex.props(styles.wrapper, wrapperStyle)}>
      <textarea
        {...rest}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        value={value}
        defaultValue={defaultValue}
        aria-invalid={invalid || undefined}
        onChange={(event) => {
          setLength(event.target.value.length);
          onChange?.(event);
        }}
        {...stylex.props(
          styles.field,
          sizeStyles[controlSize],
          resizeStyles[resize],
          invalid && styles.invalid,
          style,
        )}
      />
      {maxLength === undefined ? null : (
        <span
          // Polite rather than assertive: the count updates on every keystroke,
          // and an assertive region would interrupt the user constantly.
          aria-live="polite"
          {...stylex.props(
            styles.counter,
            characterCount >= maxLength && styles.counterAtLimit,
          )}
        >
          {characterCount} / {maxLength}
        </span>
      )}
    </div>
  );
}
