"use client";

import { useId } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { space } from "@voxai/tokens/space.stylex";
import { fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import { HelpText } from "./HelpText";
import { VisuallyHidden } from "./VisuallyHidden";
import type { PolymorphicProps } from "./style-props";

/**
 * A group of related fields under one heading.
 *
 * A real `<fieldset>` and `<legend>` rather than a styled heading above a div,
 * because that pairing is what makes a screen reader announce the group's name
 * when focus enters any control inside it. A visual heading is not announced at
 * all once the user has tabbed past it.
 */

const styles = stylex.create({
  fieldset: {
    // The browser default border and padding are reset: grouping is expressed by
    // the legend and by spacing, not by a box drawn around the fields, which
    // competes with the card the form usually already sits in.
    borderStyle: "none",
    margin: 0,
    padding: 0,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: space.lg,
  },

  header: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },

  legend: {
    // A legend is not a flex child of its fieldset, so it cannot rely on the
    // parent's gap and carries its own spacing.
    padding: 0,
    color: color.text,
    // Larger than a field label so the hierarchy reads correctly: this names a
    // group, and the labels inside name single controls.
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.snug,
  },

  fields: {
    display: "flex",
    flexDirection: "column",
    gap: space.lg,
    minWidth: 0,
  },
});

export type FieldsetProps = Omit<PolymorphicProps<"fieldset">, "form"> & {
  /** The group's name, rendered as the legend. */
  legend: React.ReactNode;
  /**
   * Hides the legend visually while keeping it as the group's accessible name,
   * for a group whose purpose a surrounding heading already states.
   */
  legendHidden?: boolean;
  /** Explains the group as a whole, shown under the legend. */
  hint?: React.ReactNode;
  /** The fields in the group. */
  children?: React.ReactNode;
};

export function Fieldset({
  legend,
  legendHidden = false,
  hint,
  style,
  children,
  ...rest
}: FieldsetProps) {
  const hintId = useId();
  const hasHint = hint !== undefined;

  return (
    <fieldset
      {...rest}
      aria-describedby={hasHint ? hintId : undefined}
      {...stylex.props(styles.fieldset, style)}
    >
      {legendHidden ? (
        <VisuallyHidden as="legend">{legend}</VisuallyHidden>
      ) : (
        <div {...stylex.props(styles.header)}>
          <legend {...stylex.props(styles.legend)}>{legend}</legend>
          {hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}
        </div>
      )}

      {legendHidden && hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}

      <div {...stylex.props(styles.fields)}>{children}</div>
    </fieldset>
  );
}
