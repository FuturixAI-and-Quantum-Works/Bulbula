"use client";

import { useEffect, useRef } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import { VisuallyHidden } from "./VisuallyHidden";
import type { PolymorphicProps } from "./style-props";

/**
 * A real `<input type="checkbox">`, restyled rather than replaced.
 *
 * The input itself carries the visual box via `appearance: none`, instead of
 * being hidden behind a decorative sibling. StyleX has no sibling combinator, so
 * a sibling box could not react to `:checked` at all without the marker API;
 * styling the input directly keeps every state, including `:indeterminate`, in
 * plain CSS and makes it impossible for the painted box to disagree with the
 * control's real value.
 *
 * The glyphs are mask images rather than child elements, because a pseudo-element
 * cannot hold an SVG and a real child would have to be positioned over an input
 * that already paints itself.
 */

/**
 * Check and dash stencils. Only the alpha channel is used, so the `stroke` color
 * here is arbitrary and is not a design value: the visible color comes from
 * `backgroundColor: currentColor` on the pseudo-element.
 */
const CHECK_MASK = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M13 4.5 6.5 11.5 3 8' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'/></svg>")`;
const DASH_MASK = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M4 8h8' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round'/></svg>")`;

const styles = stylex.create({
  row: {
    display: "inline-flex",
    // Top-aligned rather than centered: a label that wraps to two lines should
    // keep the box beside its first line, not floating in the middle.
    alignItems: "flex-start",
    gap: space.sm,
    // The whole row is the hit target, since a `<label>` forwards its clicks to
    // the control. 44px tall even when the box itself is 16px, which is what
    // makes a dense checkbox list usable with a finger.
    minHeight: size.touchTarget,
    paddingBlock: space.sm,
    cursor: "pointer",
  },

  rowDisabled: {
    cursor: "not-allowed",
  },

  box: {
    appearance: "none",
    margin: 0,
    flexShrink: 0,
    // Square regardless of the surrounding line height.
    aspectRatio: "1",
    display: "inline-block",
    position: "relative",

    borderRadius: radius.xs,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: {
      default: color.borderStrong,
      ":checked": color.accent,
      ":indeterminate": color.accent,
      ":hover:not(:disabled)": color.accentBorder,
      ":disabled": color.border,
    },

    backgroundColor: {
      default: color.surface,
      ":checked": color.accent,
      ":indeterminate": color.accent,
      ":disabled": color.bgSunken,
    },

    // The glyph inherits this, so one declaration colors both states.
    color: color.textOnSolid,

    cursor: "inherit",

    transitionProperty: "background-color, border-color, box-shadow",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: border.thick,

    // Centers the box on the first line of the label rather than on the whole
    // block, so a wrapping label still lines up.
    marginBlockStart: space.xs,

    "::after": {
      content: "",
      position: "absolute",
      inset: 0,
      maskImage: {
        default: CHECK_MASK,
        ":indeterminate": DASH_MASK,
      },
      WebkitMaskImage: {
        default: CHECK_MASK,
        ":indeterminate": DASH_MASK,
      },
      maskSize: "contain",
      maskRepeat: "no-repeat",
      maskPosition: "center",
      backgroundColor: "currentColor",
      // Hidden until checked. Opacity rather than display, so the glyph can fade
      // instead of appearing instantly.
      opacity: {
        default: 0,
        ":checked": 1,
        ":indeterminate": 1,
      },
      transitionProperty: "opacity",
      transitionDuration: duration.fast,
      transitionTimingFunction: easing.out,
    },
  },

  boxSm: { width: size.iconSm },
  boxMd: { width: size.iconMd },
  boxLg: { width: size.iconLg },

  invalid: {
    borderColor: color.dangerBorder,
    // Thicker as well as red so the state is not carried by hue alone.
    borderWidth: border.thick,
  },

  label: {
    color: color.text,
    lineHeight: lineHeight.normal,
    userSelect: "none",
  },

  labelDisabled: {
    color: color.textDisabled,
  },

  labelSm: { fontSize: fontSize.sm },
  labelMd: { fontSize: fontSize.md },
  labelLg: { fontSize: fontSize.md },
});

export type CheckboxSize = "sm" | "md" | "lg";

const boxSizeStyles = {
  sm: styles.boxSm,
  md: styles.boxMd,
  lg: styles.boxLg,
} satisfies Record<CheckboxSize, stylex.StyleXStyles>;

const labelSizeStyles = {
  sm: styles.labelSm,
  md: styles.labelMd,
  lg: styles.labelLg,
} satisfies Record<CheckboxSize, stylex.StyleXStyles>;

export type CheckboxProps = Omit<
  PolymorphicProps<"input">,
  "type" | "size" | "children"
> & {
  /** The visible text beside the box, and the control's accessible name. */
  label: React.ReactNode;
  /**
   * Keeps the label as the accessible name but removes it from view, for a
   * checkbox in a table row where the column header supplies the visible
   * context. The name is still announced.
   */
  labelHidden?: boolean;
  /** Box size. The row's hit target stays 44px regardless. Defaults to `md`. */
  size?: CheckboxSize;
  /**
   * Neither checked nor unchecked: some but not all of the children below it are
   * selected. Set as a DOM property rather than an attribute, because HTML has
   * no `indeterminate` attribute.
   */
  indeterminate?: boolean;
  /** Failed validation, for a checkbox that must be ticked to continue. */
  invalid?: boolean;
  /** Styles for the label row, for placement. `style` targets the box. */
  rowStyle?: PolymorphicProps<"label">["style"];
};

export function Checkbox({
  label,
  labelHidden = false,
  size: controlSize = "md",
  indeterminate = false,
  invalid = false,
  disabled = false,
  style,
  rowStyle,
  ...rest
}: CheckboxProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  // `indeterminate` exists only as a DOM property, so React cannot set it from
  // JSX and it has to be written after every render that changes it.
  useEffect(() => {
    const input = inputRef.current;
    if (input !== null) {
      input.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <label {...stylex.props(styles.row, disabled && styles.rowDisabled, rowStyle)}>
      <input
        {...rest}
        ref={inputRef}
        type="checkbox"
        disabled={disabled}
        aria-invalid={invalid || undefined}
        {...stylex.props(styles.box, boxSizeStyles[controlSize], invalid && styles.invalid, style)}
      />
      {labelHidden ? (
        <VisuallyHidden>{label}</VisuallyHidden>
      ) : (
        <span
          {...stylex.props(
            styles.label,
            labelSizeStyles[controlSize],
            disabled && styles.labelDisabled,
          )}
        >
          {label}
        </span>
      )}
    </label>
  );
}
