"use client";

import { useId } from "react";
import { cn } from "./cn";
import { HelpText } from "./HelpText";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A set of mutually exclusive choices, built on real `<input type="radio">`
 * elements sharing a `name`.
 *
 * Native radios are what make arrow-key navigation work: the browser treats a
 * shared `name` as one roving-tabstop group, so Up/Down and Left/Right move
 * between options and Tab leaves the group entirely. Reimplementing that with
 * `div`s and key handlers is a lot of code that ends up worse.
 *
 * Options are a prop rather than children because the group owns the `name` that
 * binds them, and passing children would let a caller forget it and silently
 * produce a set of independent checkboxes-in-radio-clothing.
 */

/**
 * A fieldset carries a default border and padding in every browser, and it is the
 * group's legend that should communicate grouping here, not a box.
 */
const fieldset = "border-0 m-0 p-0 min-w-0 flex flex-col gap-2";

/**
 * A legend is not a flex item of its fieldset, so its spacing has to come from
 * its own margin rather than the fieldset's gap.
 */
const legendClass = "p-0 mb-1 text-muted-foreground text-body-dense font-medium";

/**
 * Like `Checkbox`, the input paints itself. The inner dot is a scaled
 * pseudo-element rather than a border trick, so it can animate from nothing to
 * full size on selection.
 */
const dot = [
  "appearance-none m-0 mt-0.5 shrink-0 aspect-square size-4.5 relative inline-block",
  // Circular, which is the only reliable way a user tells a radio from a checkbox
  // before reading anything. Sized and edged like `Checkbox`, so the two sit
  // together in one form.
  "rounded-pill border border-border-strong",
  "checked:border-accent-solid not-checked:not-disabled:hover:border-muted-foreground",
  "bg-surface checked:bg-accent-solid",
  "disabled:opacity-45",
  "[cursor:inherit]",
  "transition-[background-color,border-color] duration-instant ease-out",
  "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
  "after:content-[''] after:absolute after:top-1/2 after:left-1/2",
  "after:-translate-x-1/2 after:-translate-y-1/2",
  "after:size-1.5 after:rounded-pill",
  // The inner dot, paired with the fill it sits on: white in light mode, dark ink
  // in dark mode where the fill is light.
  "after:bg-on-accent",
  "after:scale-0 checked:after:scale-100",
  "after:transition-transform after:duration-fast after:ease-out",
].join(" ");

/**
 * One choice in the group. `value` is what the form submits; `label` is what the
 * user reads.
 */
export type RadioOption = {
  value: string;
  label: React.ReactNode;
  /** Extra detail under the label, for a choice whose consequence is not obvious. */
  hint?: React.ReactNode;
  /** Unavailable, but still announced and still readable. */
  disabled?: boolean;
};

export type RadioGroupProps = Omit<
  React.ComponentPropsWithRef<"fieldset">,
  "children" | "onChange" | "form" | "className"
> & {
  /** The group's accessible name, rendered as the legend. */
  label: React.ReactNode;
  /**
   * Hides the legend visually while keeping it as the group's name, for a group
   * whose purpose is already stated by a surrounding heading.
   */
  labelHidden?: boolean;
  /**
   * Shared `name` for the radios. Generated when omitted, which is correct for a
   * client-only group; supply it when the form is posted to a server that expects
   * a specific field name.
   */
  name?: string;
  /** The available choices. */
  options: readonly RadioOption[];
  /** The selected `value`, for a controlled group. */
  value?: string;
  /** The initially selected `value`, for an uncontrolled group. */
  defaultValue?: string;
  /** Called with the newly selected `value`. */
  onChange?: (value: string) => void;
  /** Guidance for the group as a whole, rendered under the legend. */
  hint?: React.ReactNode;
  /** Lays the options out in a row, for two or three short choices. */
  horizontal?: boolean;
  /** Disables every option in the group. */
  disabled?: boolean;
  className?: string;
};

export function RadioGroup({
  label,
  labelHidden = false,
  name,
  options,
  value,
  defaultValue,
  onChange,
  hint,
  horizontal = false,
  disabled = false,
  className,
  ...rest
}: RadioGroupProps) {
  const generatedName = useId();
  const groupName = name ?? generatedName;
  const hintId = useId();

  return (
    <fieldset
      {...rest}
      // A `<fieldset>` with a `<legend>` is already a labelled group, but the
      // explicit role is what makes assistive technology announce "radio group,
      // 1 of 3" rather than reading it as a generic grouping.
      role="radiogroup"
      aria-describedby={hint === undefined ? undefined : hintId}
      className={cn(fieldset, className)}
    >
      {labelHidden ? (
        <VisuallyHidden as="legend">{label}</VisuallyHidden>
      ) : (
        <legend className={legendClass}>{label}</legend>
      )}

      {hint === undefined ? null : <HelpText id={hintId}>{hint}</HelpText>}

      <div
        className={cn(
          "flex flex-col gap-1",
          // Wraps rather than overflowing when the options do not fit the row.
          horizontal && "flex-row flex-wrap gap-x-4",
        )}
      >
        {options.map((option) => {
          const isDisabled = disabled || option.disabled === true;
          return (
            <label
              key={option.value}
              className={cn(
                "inline-flex items-start gap-3 min-h-touch py-2",
                isDisabled ? "cursor-not-allowed" : "cursor-pointer",
              )}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                // A radio group is controlled only when `value` is supplied;
                // otherwise `defaultChecked` seeds it and the DOM owns the
                // selection.
                checked={value === undefined ? undefined : value === option.value}
                defaultChecked={
                  value === undefined && defaultValue !== undefined
                    ? defaultValue === option.value
                    : undefined
                }
                disabled={isDisabled}
                onChange={(event) => {
                  if (event.target.checked) {
                    onChange?.(option.value);
                  }
                }}
                className={dot}
              />
              <span className="flex flex-col gap-1 min-w-0">
                <span
                  className={cn(
                    "text-body select-none",
                    isDisabled ? "text-disabled-foreground" : "text-foreground",
                  )}
                >
                  {option.label}
                </span>
                {option.hint === undefined ? null : <HelpText>{option.hint}</HelpText>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
