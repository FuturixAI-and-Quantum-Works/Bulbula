"use client";

import { useId } from "react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * One choice from a short set, as equal tiles with a glyph over a name: a starting point.
 *
 * Quieter than `ChoiceCards`, which gives each option a sentence of detail and a radio dot.
 * A tile is the name and nothing else, so five or six sit in one or two rows and the
 * choice reads at a glance. The chosen tile carries a tick as well as its border.
 *
 * Native radios sharing a `name`, hidden but still focusable, so arrow keys move between
 * tiles and Tab leaves the group with no key handling here. The whole tile is the label,
 * and the focus ring is drawn on it.
 */

export type ChoiceTile = {
  value: string;
  label: string;
  /** A glyph over the name, usually an `Icon`. Decorative. */
  icon?: React.ReactNode;
};

export type ChoiceTilesProps = {
  /** The group's accessible name. */
  label: string;
  /** Hides the label visually while keeping it as the group's name. */
  labelHidden?: boolean;
  options: readonly ChoiceTile[];
  value: string;
  onChange: (value: string) => void;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ChoiceTiles({
  label,
  labelHidden = false,
  options,
  value,
  onChange,
  className,
}: ChoiceTilesProps) {
  const name = useId();

  return (
    <fieldset
      role="radiogroup"
      className={cn("m-0 flex min-w-0 flex-col gap-2 border-0 p-0", className)}
    >
      {labelHidden ? (
        <VisuallyHidden as="legend">{label}</VisuallyHidden>
      ) : (
        <legend className="mb-2 p-0 text-body-dense font-medium text-muted-foreground">
          {label}
        </legend>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "group relative flex min-h-touch cursor-pointer flex-col justify-between gap-3",
              "rounded-lg border border-border-default bg-surface px-4 py-3 text-start",
              "text-body-strong text-foreground",
              "transition-[background-color,border-color] duration-fast ease-out",
              "hover:border-border-strong hover:bg-surface-hover",
              "has-checked:border-accent-solid has-checked:bg-surface-selected",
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
              className="sr-only"
            />
            <span className="flex items-start justify-between gap-2">
              {option.icon === undefined ? null : (
                <span
                  aria-hidden="true"
                  className="inline-flex text-xl text-muted-foreground group-has-checked:text-foreground"
                >
                  {option.icon}
                </span>
              )}
              <span
                aria-hidden="true"
                className="hidden text-foreground group-has-checked:inline-flex"
              >
                <Icon icon={Tick02Icon} size="sm" />
              </span>
            </span>
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
