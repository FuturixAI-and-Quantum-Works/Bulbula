import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { space } from "@voxai/tokens/space.stylex";
import { fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import { VisuallyHidden } from "./VisuallyHidden";
import type { PolymorphicProps } from "./style-props";

/**
 * The accessible name for a control.
 *
 * Always rendered as a real `<label>` with `htmlFor` rather than as styled text,
 * because a real label also expands the control's hit area: clicking the word
 * "Temperature" focuses the slider next to it.
 */

const styles = stylex.create({
  root: {
    display: "inline-flex",
    // Baseline-ish alignment for the required marker without a magic offset.
    alignItems: "center",
    gap: space.xs,
    color: color.text,
    // Medium rather than regular so a label is distinguishable from the help
    // text below it at a glance, without shouting like semibold does.
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
    // A label sits directly above its control, so it should not stretch the row
    // it is in.
    alignSelf: "flex-start",
  },
  sizeSm: { fontSize: fontSize.xs },
  sizeMd: { fontSize: fontSize.sm },
  sizeLg: { fontSize: fontSize.md },

  marker: {
    // Danger tone draws the eye, but the adjacent visually hidden word is what
    // actually conveys the requirement, so this is decoration only.
    color: color.dangerText,
    // The glyph is punctuation, so it must not be read as content by a screen
    // reader that ignores `aria-hidden` on inline text.
    userSelect: "none",
    lineHeight: lineHeight.none,
  },
});

export type LabelSize = "sm" | "md" | "lg";

const sizeStyles = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
} satisfies Record<LabelSize, stylex.StyleXStyles>;

export type LabelProps = PolymorphicProps<"label"> & {
  /** The `id` of the control this names. */
  htmlFor?: string | undefined;
  /**
   * Marks the control as required. Renders an asterisk for sighted users and
   * the word "required" for screen readers, because an asterisk alone is a
   * convention rather than an accessible cue, and color alone is never enough.
   */
  required?: boolean;
  /** Matches the control's size scale. Defaults to `md`. */
  size?: LabelSize;
};

export function Label({
  htmlFor,
  required = false,
  size = "md",
  style,
  children,
  ...rest
}: LabelProps) {
  return (
    <label
      {...rest}
      htmlFor={htmlFor}
      {...stylex.props(styles.root, sizeStyles[size], style)}
    >
      {children}
      {required ? (
        <>
          <span aria-hidden="true" {...stylex.props(styles.marker)}>
            *
          </span>
          <VisuallyHidden>(required)</VisuallyHidden>
        </>
      ) : null}
    </label>
  );
}
