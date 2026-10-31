"use client";

import { useId } from "react";
import { cn } from "./cn";
import { HelpText } from "./HelpText";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A group of related fields under one heading.
 *
 * A real `<fieldset>` and `<legend>` rather than a styled heading above a div,
 * because that pairing is what makes a screen reader announce the group's name
 * when focus enters any control inside it. A visual heading is not announced at
 * all once the user has tabbed past it.
 */

/**
 * The browser default border and padding are reset: grouping is expressed by the
 * legend and by spacing, not by a box drawn around the fields, which competes
 * with the card the form usually already sits in.
 */
const fieldset = "border-0 m-0 p-0 min-w-0 flex flex-col gap-4";

/**
 * A legend is not a flex child of its fieldset, so it cannot rely on the parent's
 * gap and carries its own spacing.
 *
 * Larger than a field label so the hierarchy reads correctly: this names a group,
 * and the labels inside name single controls.
 */
const legendClass = "p-0 text-foreground text-lg font-medium";

/**
 * The quiet group inside a section card: a hairline above it, a strong label and no
 * more. A section with four groups at the size of a section title reads as four
 * sections, so a group steps down to body size and lets the rule do the separating.
 */
const groupClass = "border-t border-border-subtle pt-5";
const groupLegendClass = "p-0 text-foreground text-body-strong";
/**
 * One field that is made of several controls, such as the days of the week: named like a
 * field label, with no rule, so it sits among its sibling fields as one of them.
 */
const fieldLegendClass = "p-0 text-foreground text-sm font-medium";

export type FieldsetProps = Omit<React.ComponentPropsWithRef<"fieldset">, "form" | "className"> & {
  /**
   * `plain` is a top-level group with a large legend. `group` is a labelled subdivision
   * of a card that already has a title: a rule above it and a body-sized legend. `field`
   * is a single multi-control field: a label-sized legend and no rule.
   */
  variant?: "plain" | "group" | "field";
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
  className?: string;
};

export function Fieldset({
  variant = "plain",
  legend,
  legendHidden = false,
  hint,
  className,
  children,
  ...rest
}: FieldsetProps) {
  const hintId = useId();
  const hasHint = hint !== undefined;
  const isGroup = variant === "group";

  return (
    <fieldset
      {...rest}
      aria-describedby={hasHint ? hintId : undefined}
      className={cn(fieldset, isGroup && groupClass, className)}
    >
      {legendHidden ? (
        <VisuallyHidden as="legend">{legend}</VisuallyHidden>
      ) : (
        <div className="flex flex-col gap-1">
          <legend
            className={
              isGroup ? groupLegendClass : variant === "field" ? fieldLegendClass : legendClass
            }
          >
            {legend}
          </legend>
          {hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}
        </div>
      )}

      {legendHidden && hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}

      <div className="flex flex-col gap-4 min-w-0">{children}</div>
    </fieldset>
  );
}
