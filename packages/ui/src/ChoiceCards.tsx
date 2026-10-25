"use client";

import { useId } from "react";
import { cn } from "./cn";
import { HelpText } from "./HelpText";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A set of mutually exclusive choices, each drawn as a card with an icon, a title
 * and a line of detail: a starting template, a plan, a kind of thing to create.
 *
 * Built on native radios sharing a `name`, like `RadioGroup`, so arrow keys move
 * between cards and Tab leaves the group without any key handling here. The radio
 * itself is visually hidden and the whole card is its label, so the hit area is the
 * card. Selection shows as an accent border and a tinted fill, never color alone: a
 * check mark appears on the chosen card.
 */

export type ChoiceCardOption = {
  value: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** A glyph above the title, usually an `Icon`. Decorative. */
  icon?: React.ReactNode;
  /** A row of small tags under the description, such as what a template turns on. */
  tags?: readonly string[];
  disabled?: boolean;
};

export type ChoiceCardsProps = {
  /** The group's accessible name. */
  label: React.ReactNode;
  /** Hides the label visually while keeping it as the group's name. */
  labelHidden?: boolean;
  options: readonly ChoiceCardOption[];
  value: string;
  onChange: (value: string) => void;
  hint?: React.ReactNode;
  /**
   * `grid` lays the cards out up to three across, icon above the title. `list` is
   * the ElevenLabs template browser's card: two across at most, the icon inline
   * before the title, the description clamped to two lines and the tags below, for
   * a column beside a preview of the chosen option.
   */
  layout?: "grid" | "list";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const card = [
  "relative flex flex-col gap-2 p-4 min-h-touch rounded-lg border bg-surface text-start",
  "border-border-default cursor-pointer",
  "transition-[background-color,border-color] duration-fast ease-out",
  "hover:border-border-strong hover:bg-surface-hover",
  // The hidden radio takes focus, so the ring is drawn on the card around it.
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-offset-2",
  "has-[:checked]:border-accent has-[:checked]:bg-accent-subtle",
  "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60",
].join(" ");

const mark = [
  "absolute top-3 end-3 size-5 rounded-full border border-border-strong bg-surface",
  "flex items-center justify-center",
  "transition-[background-color,border-color] duration-fast ease-out",
  "group-has-[:checked]:border-accent-solid group-has-[:checked]:bg-accent-solid",
  "after:content-[''] after:size-1 after:rounded-full after:bg-on-accent",
  "after:scale-0 group-has-[:checked]:after:scale-100",
  "after:transition-transform after:duration-fast after:ease-out",
].join(" ");

export function ChoiceCards({
  label,
  labelHidden = false,
  options,
  value,
  onChange,
  hint,
  layout = "grid",
  className,
}: ChoiceCardsProps) {
  const name = useId();
  const hintId = useId();
  const isList = layout === "list";

  return (
    <fieldset
      role="radiogroup"
      aria-describedby={hint === undefined ? undefined : hintId}
      className={cn("border-0 m-0 p-0 min-w-0 flex flex-col gap-2", className)}
    >
      {labelHidden ? (
        <VisuallyHidden as="legend">{label}</VisuallyHidden>
      ) : (
        <legend className="p-0 mb-1 text-foreground text-sm font-medium leading-snug">
          {label}
        </legend>
      )}
      {hint === undefined ? null : <HelpText id={hintId}>{hint}</HelpText>}
      <div
        className={cn(
          "grid gap-3 grid-cols-1",
          isList ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3",
        )}
      >
        {options.map((option) => (
          <label key={option.value} className={cn("group", card)}>
            <input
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
            <span aria-hidden="true" className={mark} />
            {isList ? (
              <span className="flex items-center gap-2 pe-6">
                {option.icon === undefined ? null : (
                  <span aria-hidden="true" className="inline-flex shrink-0 text-voice-foreground">
                    {option.icon}
                  </span>
                )}
                <span className="text-base font-medium text-foreground leading-snug truncate">
                  {option.title}
                </span>
              </span>
            ) : (
              <>
                {option.icon === undefined ? null : (
                  <span aria-hidden="true" className="text-accent-foreground text-xl">
                    {option.icon}
                  </span>
                )}
                <span className="pe-6 text-base font-medium text-foreground leading-snug">
                  {option.title}
                </span>
              </>
            )}
            {option.description === undefined ? null : (
              <span
                className={cn(
                  "text-sm text-muted-foreground leading-normal",
                  isList && "line-clamp-2",
                )}
              >
                {option.description}
              </span>
            )}
            {option.tags === undefined || option.tags.length === 0 ? null : (
              <span className="flex flex-wrap gap-1 mt-auto pt-1">
                {option.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center h-control-xs px-2 rounded-sm border border-border-default bg-surface text-xs text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
