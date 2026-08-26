import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { font, fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * A native `<select>` with the platform chevron replaced by our own.
 *
 * Native is deliberate. A custom listbox has to reimplement type-ahead, arrow
 * and Home/End navigation, and the whole focus-trap dance, and it loses the OS
 * picker on mobile, which is a better experience than any div-based menu. The
 * cost is that option rows cannot be styled, and that is a fair trade.
 *
 * Reach for a custom combobox only when the requirement genuinely exceeds a
 * native select: search-as-you-type over hundreds of options, multi-select
 * chips, or per-option icons.
 */

const styles = stylex.create({
  wrapper: {
    // Establishes the containing block for the chevron.
    position: "relative",
    display: "flex",
    alignItems: "center",
    minWidth: 0,
  },

  field: {
    // Removes the platform chevron and the OS bezel so the control matches the
    // rest of the form. The replacement chevron is rendered below, and the
    // control keeps working with the keyboard because the element is unchanged.
    appearance: "none",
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

    fontFamily: font.sans,
    lineHeight: lineHeight.none,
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

    cursor: {
      default: "pointer",
      ":disabled": "not-allowed",
    },

    ":disabled": {
      WebkitTextFillColor: color.textDisabled,
    },
  },

  // Inline padding is asymmetric: the trailing side reserves room for the
  // chevron so a long option label can never run underneath it.
  fieldSm: {
    height: size.controlSm,
    paddingInlineStart: space.sm,
    paddingInlineEnd: space.xxl,
    fontSize: fontSize.sm,
    borderRadius: radius.sm,
  },
  fieldMd: {
    height: size.controlMd,
    paddingInlineStart: space.md,
    paddingInlineEnd: space.xxl,
    fontSize: fontSize.md,
  },
  fieldLg: {
    height: size.controlLg,
    paddingInlineStart: space.lg,
    paddingInlineEnd: space.xxxl,
    fontSize: fontSize.md,
  },

  invalid: {
    borderColor: color.dangerBorder,
    borderWidth: border.thick,
  },

  /**
   * Shown while the placeholder option is selected, so an unset select reads as
   * empty rather than as a real choice the user made.
   */
  placeholderSelected: {
    color: color.textSubtle,
  },

  chevron: {
    position: "absolute",
    // Sits inside the padding reserved above.
    insetInlineEnd: space.md,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    // Clicks must reach the select underneath, which owns the picker.
    pointerEvents: "none",
    color: color.textMuted,
    lineHeight: lineHeight.none,
  },

  chevronDisabled: {
    color: color.textDisabled,
  },

  /**
   * The glyph is sized in CSS rather than through the SVG `width`/`height`
   * attributes, because a token is a CSS custom property and an SVG geometry
   * attribute cannot resolve `var()`.
   */
  chevronIcon: {
    width: size.iconSm,
    height: size.iconSm,
    display: "block",
  },
});

export type SelectSize = "sm" | "md" | "lg";

const fieldSizeStyles = {
  sm: styles.fieldSm,
  md: styles.fieldMd,
  lg: styles.fieldLg,
} satisfies Record<SelectSize, stylex.StyleXStyles>;

/**
 * The sentinel value for the placeholder option. The empty string is what a
 * native select reports for an option with no value, so a required select with
 * the placeholder still chosen fails HTML validation on submit for free.
 */
const PLACEHOLDER_VALUE = "";

export type SelectProps = Omit<PolymorphicProps<"select">, "size" | "multiple"> & {
  /** Height from the shared control scale. Defaults to `md`. */
  size?: SelectSize;
  /** Failed validation. Sets `aria-invalid` and thickens the border. */
  invalid?: boolean;
  /**
   * Text for the empty choice, for example "Select a voice". Rendered as a
   * disabled option so it can be shown but not re-picked once a real value is
   * chosen.
   */
  placeholder?: string;
  /** `<option>` and `<optgroup>` elements. */
  children?: React.ReactNode;
  /** Styles for the positioning wrapper, for width and placement. */
  wrapperStyle?: PolymorphicProps<"div">["style"];
};

export function Select({
  size: controlSize = "md",
  invalid = false,
  placeholder,
  disabled = false,
  value,
  defaultValue,
  style,
  wrapperStyle,
  children,
  ...rest
}: SelectProps) {
  // Uncontrolled selects need the placeholder to win initially, which only
  // happens if it is the default value.
  const resolvedDefaultValue =
    defaultValue === undefined && value === undefined && placeholder !== undefined
      ? PLACEHOLDER_VALUE
      : defaultValue;

  const showsPlaceholder = value === PLACEHOLDER_VALUE;

  return (
    <div {...stylex.props(styles.wrapper, wrapperStyle)}>
      <select
        {...rest}
        disabled={disabled}
        value={value}
        defaultValue={resolvedDefaultValue}
        aria-invalid={invalid || undefined}
        {...stylex.props(
          styles.field,
          fieldSizeStyles[controlSize],
          invalid && styles.invalid,
          showsPlaceholder && styles.placeholderSelected,
          style,
        )}
      >
        {placeholder === undefined ? null : (
          // `disabled` keeps it out of the list once a real option is chosen,
          // while `hidden` removes it from the popup on browsers that honour
          // that, so the user is not offered "no choice" as a choice.
          <option value={PLACEHOLDER_VALUE} disabled hidden>
            {placeholder}
          </option>
        )}
        {children}
      </select>
      <span
        aria-hidden="true"
        {...stylex.props(styles.chevron, disabled && styles.chevronDisabled)}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          // Inherits the wrapper's token color rather than hardcoding a stroke,
          // so the chevron follows the disabled and themed states.
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          {...stylex.props(styles.chevronIcon)}
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </span>
    </div>
  );
}
