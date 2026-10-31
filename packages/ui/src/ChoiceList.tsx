"use client";

import { useId } from "react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { Badge } from "./Badge";
import { Card } from "./Card";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * One choice from a short list, as rows in a single card: a template, a voice, a
 * number.
 *
 * Native radios sharing a `name`, so arrow keys move between rows and Tab leaves the
 * group with no key handling here. The radio is visually hidden and its label stretches
 * over the whole row, so the hit area is the row. Selection shows as a filled row and a
 * filled mark, and with `chosenLabel` as a word as well: never colour alone.
 *
 * A row can carry a control of its own (`action`, such as a play button) that sits above
 * the stretched label and does not choose the row when pressed, and a line that only the
 * chosen row shows (`detail`, such as the greeting the template would open with).
 *
 * `ChoiceCards` is the other shape, for a few large cards with tags. This one is for
 * a list long enough that the rows should read as one object.
 */

export type ChoiceListOption = {
  value: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** A glyph in a tile before the text, usually an `Icon`. Decorative. */
  icon?: React.ReactNode;
  /** A control before the text that acts on its own. It must carry its own name. */
  action?: React.ReactNode;
  /** A line under the text, shown while this row is the chosen one. */
  detail?: React.ReactNode;
  /** A short note at the trailing edge, such as where a number is in use. */
  note?: React.ReactNode;
  disabled?: boolean;
};

export type ChoiceListProps = {
  /** The group's accessible name. */
  label: React.ReactNode;
  /** Hides the label visually while keeping it as the group's name. */
  labelHidden?: boolean;
  options: readonly ChoiceListOption[];
  value: string;
  onChange: (value: string) => void;
  /** `dense` is a shorter row for plain values, such as phone numbers. */
  density?: "roomy" | "dense";
  /** A word shown on the chosen row in place of its mark, such as "Chosen". */
  chosenLabel?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const mark = [
  "shrink-0 size-4.5 rounded-pill border border-border-strong bg-surface",
  "flex items-center justify-center",
  "transition-[background-color,border-color] duration-fast ease-out",
  "group-has-[:checked]:border-accent-solid group-has-[:checked]:bg-accent-solid",
  "after:content-[''] after:size-1.5 after:rounded-pill after:bg-on-accent",
  "after:scale-0 group-has-[:checked]:after:scale-100",
  "after:transition-transform after:duration-fast after:ease-out",
].join(" ");

export function ChoiceList({
  label,
  labelHidden = false,
  options,
  value,
  onChange,
  density = "roomy",
  chosenLabel,
  className,
}: ChoiceListProps) {
  const name = useId();

  return (
    <fieldset
      role="radiogroup"
      className={cn("border-0 m-0 p-0 min-w-0 flex flex-col gap-2", className)}
    >
      {labelHidden ? (
        <VisuallyHidden as="legend">{label}</VisuallyHidden>
      ) : (
        <legend className="p-0 mb-1 text-muted-foreground text-body-dense font-medium">
          {label}
        </legend>
      )}
      <Card padding="none" className="overflow-hidden">
        <div className="flex flex-col divide-y divide-border-subtle">
          {options.map((option, index) => {
            const id = `${name}-${index}`;
            return (
              <div
                key={option.value}
                className={cn(
                  "group relative flex items-center gap-4 px-5",
                  density === "roomy" ? "py-4" : "py-3 min-h-touch",
                  "transition-[background-color] duration-instant ease-out",
                  "hover:bg-surface-hover has-[:checked]:bg-surface-selected",
                  "has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring",
                  "has-[:disabled]:opacity-60",
                )}
              >
                {option.action === undefined ? null : (
                  <span className="relative z-10 shrink-0">{option.action}</span>
                )}
                <input
                  id={id}
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={value === option.value}
                  disabled={option.disabled === true}
                  onChange={(event) => {
                    if (event.target.checked) onChange(option.value);
                  }}
                  className="sr-only"
                />
                {/*
                  The label stretches over the whole row, behind the row's own control, so
                  a press anywhere chooses the row except on the control.
                */}
                <label
                  htmlFor={id}
                  className={cn(
                    "flex flex-1 items-center gap-4 min-w-0 cursor-pointer",
                    "after:content-[''] after:absolute after:inset-0",
                    "group-has-[:disabled]:cursor-not-allowed",
                  )}
                >
                  {option.icon === undefined ? null : (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex shrink-0 items-center justify-center size-9 rounded-md border",
                        "bg-background-sunken border-border-default text-muted-foreground",
                        "group-has-[:checked]:bg-accent-solid group-has-[:checked]:border-accent-solid",
                        "group-has-[:checked]:text-on-accent",
                        "transition-[background-color,color] duration-fast ease-out",
                      )}
                    >
                      {option.icon}
                    </span>
                  )}
                  <span className="flex flex-col flex-1 min-w-0 gap-0.5">
                    <span className="text-body-strong text-foreground">{option.title}</span>
                    {option.description === undefined ? null : (
                      <span className="text-body-dense text-muted-foreground">
                        {option.description}
                      </span>
                    )}
                    {option.detail === undefined ? null : (
                      <span className="hidden group-has-[:checked]:block mt-1 min-w-0">
                        {option.detail}
                      </span>
                    )}
                  </span>
                  {option.note === undefined ? null : (
                    <span className="inline-flex items-center gap-1 min-w-0 text-end text-caption text-subtle-foreground">
                      {option.note}
                    </span>
                  )}
                  {chosenLabel === undefined ? null : (
                    <Badge
                      startIcon={<Icon icon={Tick02Icon} size="sm" />}
                      className="hidden group-has-[:checked]:inline-flex"
                    >
                      {chosenLabel}
                    </Badge>
                  )}
                  <span
                    aria-hidden="true"
                    className={cn(mark, chosenLabel !== undefined && "group-has-[:checked]:hidden")}
                  />
                </label>
              </div>
            );
          })}
        </div>
      </Card>
    </fieldset>
  );
}
