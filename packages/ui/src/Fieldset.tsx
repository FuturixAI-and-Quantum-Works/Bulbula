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
const legendClass = "p-0 text-foreground text-lg font-semibold leading-snug";

export type FieldsetProps = Omit<React.ComponentPropsWithRef<"fieldset">, "form" | "className"> & {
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
  legend,
  legendHidden = false,
  hint,
  className,
  children,
  ...rest
}: FieldsetProps) {
  const hintId = useId();
  const hasHint = hint !== undefined;

  return (
    <fieldset
      {...rest}
      aria-describedby={hasHint ? hintId : undefined}
      className={cn(fieldset, className)}
    >
      {legendHidden ? (
        <VisuallyHidden as="legend">{legend}</VisuallyHidden>
      ) : (
        <div className="flex flex-col gap-1">
          <legend className={legendClass}>{legend}</legend>
          {hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}
        </div>
      )}

      {legendHidden && hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}

      <div className="flex flex-col gap-4 min-w-0">{children}</div>
    </fieldset>
  );
}
