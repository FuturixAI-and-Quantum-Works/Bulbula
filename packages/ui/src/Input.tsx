import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { font, fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * The only primitive that renders a text `<input>`.
 *
 * Adornments are rendered as siblings inside a wrapper rather than as absolutely
 * positioned overlays, so the input's own padding shrinks to make room for them
 * and long text can never slide underneath an icon.
 *
 * The wrapper carries the border and the focus ring, not the input. That way an
 * adornment sits inside the visible box and the whole control reads as one
 * field, which an input with a separately-bordered icon beside it does not.
 */

const styles = stylex.create({
  wrapper: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,

    backgroundColor: {
      default: color.surface,
      ":has(:disabled)": color.bgSunken,
    },

    borderRadius: radius.md,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: color.border,

    transitionProperty: "border-color, box-shadow, background-color",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    // Lets a caller put the field in a flex row without it overflowing on a
    // long value.
    minWidth: 0,

    // `:focus-within` rather than `:focus` because focus lands on the inner
    // input while the ring belongs to the wrapper that draws the box.
    ":focus-within": {
      borderColor: color.focusRing,
      // A ring drawn with `outline` on the wrapper would be clipped by an
      // adornment's own background, so the emphasis is a border color change
      // plus an outline offset outward from the box.
      outlineStyle: "solid",
      outlineWidth: border.thick,
      outlineColor: color.focusRing,
      outlineOffset: border.thin,
    },

    ":hover:not(:focus-within)": {
      borderColor: color.borderStrong,
    },
  },

  invalid: {
    borderColor: color.dangerBorder,
    // Thicker as well as red, so the invalid state survives a red-green color
    // deficiency and a greyscale screenshot. Color is never the only channel.
    borderWidth: border.thick,
  },

  disabled: {
    cursor: "not-allowed",
  },

  // Height lives on the wrapper so the border is included in the control height
  // and a field lines up with a button of the same size.
  wrapperSm: {
    minHeight: size.controlSm,
    paddingInline: space.sm,
    borderRadius: radius.sm,
  },
  wrapperMd: {
    minHeight: size.controlMd,
    paddingInline: space.md,
  },
  wrapperLg: {
    minHeight: size.controlLg,
    paddingInline: space.lg,
  },

  field: {
    // The input is a bare text surface: the wrapper owns every visual affordance
    // so the two can never disagree about the field's state.
    appearance: "none",
    backgroundColor: "transparent",
    borderStyle: "none",
    outlineStyle: "none",
    padding: 0,
    margin: 0,

    // Fills the wrapper so clicking anywhere in the box focuses the text, rather
    // than only the glyph-width of the current value.
    flexGrow: 1,
    // Without this an input refuses to shrink below its default size and forces
    // the wrapper wider than its container.
    minWidth: 0,
    width: "100%",
    // Stretches to the wrapper's height so the click target is the full box.
    alignSelf: "stretch",

    fontFamily: font.sans,
    // `none` so the text sits exactly on the control's height rather than being
    // pushed off-center by a multiplier.
    lineHeight: lineHeight.none,
    color: {
      default: color.text,
      ":disabled": color.textDisabled,
    },

    "::placeholder": {
      // Subtle rather than muted: placeholder text must be clearly lighter than
      // a real value, or an empty field looks filled in.
      color: color.textSubtle,
    },

    ":disabled": {
      cursor: "not-allowed",
      // Safari otherwise overrides the color of a disabled input with its own.
      WebkitTextFillColor: color.textDisabled,
    },
  },

  fieldSm: { fontSize: fontSize.sm },
  fieldMd: { fontSize: fontSize.md },
  fieldLg: { fontSize: fontSize.md },

  adornment: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    // Never squeezed by a long value, never stretched by a short one.
    flexShrink: 0,
    color: color.textMuted,
    // An adornment is decoration or a unit label; clicks belong to the input
    // behind it, which the label's `htmlFor` already targets.
    pointerEvents: "none",
    lineHeight: lineHeight.none,
  },
});

export type InputSize = "sm" | "md" | "lg";

/**
 * Text-entry types only. `checkbox`, `radio`, and `range` have their own
 * primitives because their semantics and styling have nothing in common with a
 * text field, and `file` needs a different control entirely.
 */
export type InputType = "text" | "email" | "password" | "tel" | "url" | "search" | "number";

const wrapperSizeStyles = {
  sm: styles.wrapperSm,
  md: styles.wrapperMd,
  lg: styles.wrapperLg,
} satisfies Record<InputSize, stylex.StyleXStyles>;

const fieldSizeStyles = {
  sm: styles.fieldSm,
  md: styles.fieldMd,
  lg: styles.fieldLg,
} satisfies Record<InputSize, stylex.StyleXStyles>;

export type InputProps = Omit<PolymorphicProps<"input">, "type" | "size"> & {
  /** Height from the shared control scale. Defaults to `md`. */
  size?: InputSize;
  /**
   * Failed validation. Sets `aria-invalid` and thickens the border as well as
   * reddening it. The message itself belongs to `Field`.
   */
  invalid?: boolean;
  /** Leading icon or unit, for example a search glyph or a currency symbol. */
  startAdornment?: React.ReactNode;
  /** Trailing icon or unit, for example "ms" on a duration field. */
  endAdornment?: React.ReactNode;
  /** Text-entry type. Defaults to `text`. */
  type?: InputType;
  /**
   * Styles applied to the outer box rather than the text surface, for width and
   * placement. `style` targets the input itself.
   */
  wrapperStyle?: PolymorphicProps<"div">["style"];
};

export function Input({
  size: controlSize = "md",
  invalid = false,
  startAdornment,
  endAdornment,
  type = "text",
  disabled = false,
  style,
  wrapperStyle,
  ...rest
}: InputProps) {
  return (
    <div
      {...stylex.props(
        styles.wrapper,
        wrapperSizeStyles[controlSize],
        invalid && styles.invalid,
        disabled && styles.disabled,
        wrapperStyle,
      )}
    >
      {startAdornment === undefined ? null : (
        <span aria-hidden="true" {...stylex.props(styles.adornment)}>
          {startAdornment}
        </span>
      )}
      <input
        {...rest}
        type={type}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        {...stylex.props(styles.field, fieldSizeStyles[controlSize], style)}
      />
      {endAdornment === undefined ? null : (
        <span aria-hidden="true" {...stylex.props(styles.adornment)}>
          {endAdornment}
        </span>
      )}
    </div>
  );
}
