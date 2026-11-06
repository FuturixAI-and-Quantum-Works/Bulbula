"use client";

import { useId } from "react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";

/**
 * One choice from a short row of pills, with the chosen one marked by a tick as well as
 * its border: a preset to start from.
 *
 * Native radios under the pills, sharing a `name`, which is what gives arrow-key movement
 * and a single tab stop for the group. The input fills its pill invisibly, so the whole
 * pill is the target and the browser draws the focus ring on the pill, not on a hidden dot.
 *
 * `value` may match none of the options. A stack edited by hand is no longer any preset,
 * and the group then shows nothing chosen rather than pretending.
 */

export type ChoiceChip = {
  value: string;
  label: string;
};

export type ChoiceChipsProps = {
  /** The group's name, painted as a small heading above the pills. */
  label: string;
  options: readonly ChoiceChip[];
  /** The chosen option's value, or null when none is. */
  value: string | null;
  onChange: (value: string) => void;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ChoiceChips({ label, options, value, onChange, className }: ChoiceChipsProps) {
  const name = useId();

  return (
    <fieldset className={cn("m-0 flex min-w-0 flex-col gap-2 border-0 p-0", className)}>
      <legend className="mb-2 p-0 font-sans text-body-dense font-medium text-muted-foreground">
        {label}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "group relative inline-flex min-h-control-md pointer-coarse:min-h-touch items-center gap-2",
              "cursor-pointer rounded-pill border border-border-strong bg-surface px-4 py-1",
              "font-sans text-sm font-medium text-muted-foreground",
              "transition-[background-color,color,border-color] duration-instant ease-out",
              "hover:bg-surface-hover hover:text-foreground",
              "has-checked:border-accent-solid has-checked:bg-surface-selected has-checked:text-foreground",
              "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={(event) => {
                if (event.target.checked) onChange(option.value);
              }}
              className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
            />
            <span aria-hidden="true" className="hidden group-has-checked:inline-flex">
              <Icon icon={Tick02Icon} size="sm" />
            </span>
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
