import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, space } from "@voxai/tokens/space.stylex";
import { fontSize, fontWeight } from "@voxai/tokens/type.stylex";
import type { BaseProps } from "./style-props";

/**
 * A rule separating content.
 *
 * Renders `<hr>` when it is purely a separator and a labelled group when it
 * carries text, because a divider with a label ("Advanced settings", "or") is
 * a heading for the content below it, and marking it up as an `hr` would hide
 * that from a screen reader.
 *
 * A border here is correct rather than a shadow: this line communicates
 * structure, and the shadows-for-elevation rule only applies to borders that
 * exist to fake depth.
 */

const styles = stylex.create({
  horizontal: {
    borderWidth: 0,
    borderTopWidth: border.thin,
    borderTopStyle: "solid",
    borderTopColor: color.border,
    margin: 0,
    width: "100%",
    flexShrink: 0,
  },
  vertical: {
    borderWidth: 0,
    borderLeftWidth: border.thin,
    borderLeftStyle: "solid",
    borderLeftColor: color.border,
    margin: 0,
    alignSelf: "stretch",
    // A vertical divider inside a row of controls needs a minimum height when
    // the row's items are shorter than the row itself.
    minHeight: "1em",
    flexShrink: 0,
  },
  subtle: {
    borderTopColor: color.borderSubtle,
    borderLeftColor: color.borderSubtle,
  },

  /** Labelled variant: a rule on each side of centered text. */
  labelled: {
    display: "flex",
    alignItems: "center",
    gap: space.md,
    width: "100%",
  },
  labelLine: {
    height: border.thin,
    backgroundColor: color.border,
    flexGrow: 1,
  },
  /**
   * The labelled variant draws its rules as backgrounds rather than borders, so
   * it needs its own subtle style; the border-based one above has no effect here.
   */
  labelLineSubtle: {
    backgroundColor: color.borderSubtle,
  },
  labelText: {
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    color: color.textMuted,
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
});

export type DividerProps = BaseProps & {
  /** Defaults to horizontal. */
  orientation?: "horizontal" | "vertical";
  /** A fainter rule, for dividing rows inside an already-bordered card. */
  subtle?: boolean;
  /**
   * Text sitting in the middle of the rule. Changes the markup from `hr` to a
   * labelled group, since a labelled divider names the content that follows.
   */
  label?: string;
};

export function Divider({
  orientation = "horizontal",
  subtle = false,
  label,
  style,
  ...rest
}: DividerProps) {
  if (label !== undefined) {
    return (
      <div {...rest} {...stylex.props(styles.labelled, style)} role="separator" aria-label={label}>
        <span
          {...stylex.props(styles.labelLine, subtle && styles.labelLineSubtle)}
          aria-hidden="true"
        />
        <span {...stylex.props(styles.labelText)}>{label}</span>
        <span
          {...stylex.props(styles.labelLine, subtle && styles.labelLineSubtle)}
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    <hr
      {...rest}
      {...stylex.props(
        orientation === "vertical" ? styles.vertical : styles.horizontal,
        subtle && styles.subtle,
        style,
      )}
      // A vertical rule needs this explicitly; `hr` is announced as a
      // horizontal separator by default.
      aria-orientation={orientation}
    />
  );
}
