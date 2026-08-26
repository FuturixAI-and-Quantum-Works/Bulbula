"use client";

import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, shadow, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import { VisuallyHidden } from "./VisuallyHidden";
import type { PolymorphicProps } from "./style-props";

/**
 * A real `<input type="checkbox">` painted as a track with a sliding thumb.
 *
 * A switch rather than a checkbox is the right control when the change takes
 * effect immediately, with no save step: "record calls" flips on and stays on.
 * A checkbox implies a pending form submission.
 *
 * Like `Checkbox`, the input styles itself rather than hiding behind a
 * decorative sibling, since StyleX has no sibling combinator to sync a sibling
 * against `:checked`. The thumb is a pseudo-element of the input, so it cannot
 * fall out of step with the real value.
 */

const styles = stylex.create({
  row: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.md,
    minHeight: size.touchTarget,
    paddingBlock: space.sm,
    cursor: "pointer",
  },

  rowDisabled: {
    cursor: "not-allowed",
  },

  /**
   * Label first, switch last in the visual order, which is the convention for a
   * settings row: the name on the left, the state on the right.
   */
  rowReversed: {
    justifyContent: "space-between",
    width: "100%",
  },

  track: {
    appearance: "none",
    margin: 0,
    flexShrink: 0,
    position: "relative",
    // Pill, not rounded rectangle: the shape is what distinguishes a switch from
    // a checkbox at a glance.
    borderRadius: radius.full,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: {
      default: color.borderStrong,
      ":checked": color.accent,
      ":disabled": color.border,
    },

    backgroundColor: {
      // Off reads as a filled inert track rather than an empty outline, so the
      // control looks like a switch even before it is touched.
      default: color.bgSunken,
      ":checked": color.accent,
      ":hover:not(:checked):not(:disabled)": color.surfaceHover,
      ":disabled": color.bgSunken,
    },

    cursor: "inherit",

    transitionProperty: "background-color, border-color",
    transitionDuration: duration.fast,
    transitionTimingFunction: easing.out,

    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: border.thick,

    /**
     * The thumb. Positioned by inset rather than by a translate percentage, so
     * its travel is expressed in the same token as the padding that insets it
     * and the two cannot drift apart.
     */
    "::after": {
      content: "",
      position: "absolute",
      // Vertically centered inside the track's border box.
      top: "50%",
      translate: "0 -50%",
      insetInlineStart: {
        default: border.thin,
        // Anchoring to the trailing edge when on, rather than computing a
        // distance, keeps the geometry correct at every track width.
        ":checked": "auto",
      },
      insetInlineEnd: {
        default: "auto",
        ":checked": border.thin,
      },
      borderRadius: radius.full,
      backgroundColor: {
        default: color.surface,
        ":disabled": color.textDisabled,
      },
      // A contact shadow so a white thumb stays readable against the light
      // off-state track, and reads as sitting above it.
      boxShadow: shadow.sm,
      transitionProperty: "inset-inline-start, inset-inline-end, background-color",
      transitionDuration: duration.fast,
      transitionTimingFunction: easing.out,
    },
  },

  // Track dimensions come from the switch scale rather than the icon scale, so
  // the track-to-thumb proportion is stated once in the tokens instead of being
  // an accident of which icon sizes happened to pair well.
  trackSm: {
    height: size.switchTrackSmH,
    width: size.switchTrackSmW,
    "::after": {
      width: size.switchThumbSm,
      height: size.switchThumbSm,
    },
  },
  trackMd: {
    height: size.switchTrackMdH,
    width: size.switchTrackMdW,
    "::after": {
      width: size.switchThumbMd,
      height: size.switchThumbMd,
    },
  },
  trackLg: {
    height: size.switchTrackLgH,
    width: size.switchTrackLgW,
    "::after": {
      width: size.switchThumbLg,
      height: size.switchThumbLg,
    },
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

export type SwitchSize = "sm" | "md" | "lg";

const trackSizeStyles = {
  sm: styles.trackSm,
  md: styles.trackMd,
  lg: styles.trackLg,
} satisfies Record<SwitchSize, stylex.StyleXStyles>;

const labelSizeStyles = {
  sm: styles.labelSm,
  md: styles.labelMd,
  lg: styles.labelLg,
} satisfies Record<SwitchSize, stylex.StyleXStyles>;

export type SwitchProps = Omit<
  PolymorphicProps<"input">,
  "type" | "size" | "children" | "role"
> & {
  /** The visible text, and the control's accessible name. */
  label: React.ReactNode;
  /**
   * Hides the label visually while keeping it as the accessible name, for a
   * switch in a table row that already has a column header.
   */
  labelHidden?: boolean;
  /** Track size. The row's hit target stays 44px regardless. Defaults to `md`. */
  size?: SwitchSize;
  /**
   * Puts the label first and pushes the switch to the far edge, filling the
   * container's width. The layout for a settings list.
   */
  labelFirst?: boolean;
  /** Styles for the label row, for placement. `style` targets the track. */
  rowStyle?: PolymorphicProps<"label">["style"];
};

export function Switch({
  label,
  labelHidden = false,
  size: controlSize = "md",
  labelFirst = false,
  disabled = false,
  style,
  rowStyle,
  ...rest
}: SwitchProps) {
  const control = (
    <input
      {...rest}
      type="checkbox"
      // `role="switch"` so it is announced as on/off rather than as
      // checked/unchecked, which is what the visual actually communicates.
      // The element stays a checkbox, so Space still toggles it and it still
      // posts with a form.
      role="switch"
      disabled={disabled}
      {...stylex.props(styles.track, trackSizeStyles[controlSize], style)}
    />
  );

  const text = labelHidden ? (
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
  );

  return (
    <label
      {...stylex.props(
        styles.row,
        labelFirst && !labelHidden && styles.rowReversed,
        disabled && styles.rowDisabled,
        rowStyle,
      )}
    >
      {labelFirst ? (
        <>
          {text}
          {control}
        </>
      ) : (
        <>
          {control}
          {text}
        </>
      )}
    </label>
  );
}
