"use client";

import { useId } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Button } from "./Button";
import { cn } from "./cn";
import { HelpText } from "./HelpText";
import { Popover } from "./Popover";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A real `<input type="checkbox">` painted as a track with a sliding thumb.
 *
 * A switch rather than a checkbox is the right control when the change takes
 * effect immediately, with no save step: "record calls" flips on and stays on.
 * A checkbox implies a pending form submission.
 *
 * Like `Checkbox`, the input paints itself rather than hiding behind a decorative
 * sibling. Tailwind's `peer` would make a sibling possible, but the thumb stays a
 * pseudo-element of the real input so it cannot fall out of step with the value.
 */

const track = cva(
  [
    "appearance-none m-0 shrink-0 relative",
    // Pill, not rounded rectangle: the shape is what distinguishes a switch from
    // a checkbox at a glance.
    "rounded-full border border-border-strong",
    "checked:border-accent-solid disabled:border-border-default",
    // Off reads as a filled inert track rather than an empty outline, so the
    // control looks like a switch even before it is touched.
    // `accent-solid` like every other filled control, so a switch and a checkbox
    // in the same form are the same teal. The thumb stays `bg-surface`, which
    // inverts with the theme and keeps the pair above 3:1 in both.
    "bg-background-sunken checked:bg-accent-solid",
    "not-checked:not-disabled:hover:bg-surface-hover",
    "disabled:bg-background-sunken",
    "[cursor:inherit]",
    "transition-[background-color,border-color] duration-fast ease-out",
    "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
    // The thumb, vertically centered inside the track's border box. Positioned by
    // inset rather than by a translate percentage, so its travel is expressed in
    // the same unit as the padding that insets it and the two cannot drift apart.
    //
    // Anchoring to the trailing edge when on, rather than computing a distance,
    // keeps the geometry correct at every track width.
    "after:content-[''] after:absolute after:top-1/2 after:-translate-y-1/2",
    "after:start-px checked:after:start-auto checked:after:end-px",
    "after:rounded-full",
    // A contact shadow so a white thumb stays readable against the light
    // off-state track, and reads as sitting above it.
    "after:bg-surface disabled:after:bg-disabled-foreground after:shadow-sm",
    "after:transition-[inset-inline-start,inset-inline-end,background-color]",
    "after:duration-fast after:ease-out",
  ],
  {
    variants: {
      /**
       * Width and thumb come from the switch scale, so the track-to-thumb
       * proportion is stated once in the theme instead of being an accident of
       * which icon sizes happened to pair well.
       *
       * Height is a spacing step rather than a token, because the theme defines
       * switch widths and thumbs but no track heights. Each is its thumb plus one
       * spacing step, which is the 2px of breathing room above and below that the
       * inset positioning above assumes.
       */
      size: {
        sm: "w-switch-track-sm h-5 after:size-switch-thumb-sm",
        md: "w-switch-track-md h-6 after:size-switch-thumb-md",
        lg: "w-switch-track-lg h-8 after:size-switch-thumb-lg",
      },
    },
    defaultVariants: { size: "md" },
  },
);

const labelText = cva("select-none", {
  variants: {
    size: {
      sm: "text-sm",
      md: "text-base",
      lg: "text-base",
    },
    disabled: {
      true: "text-disabled-foreground",
      false: "text-foreground",
    },
  },
  defaultVariants: { size: "md", disabled: false },
});

export type SwitchSize = NonNullable<VariantProps<typeof track>["size"]>;

export type SwitchProps = Omit<
  React.ComponentPropsWithRef<"input">,
  "type" | "size" | "children" | "role" | "className"
> & {
  /**
   * Guidance under the row, wired to the input with `aria-describedby`.
   *
   * The switch owns its own hint rather than being wrapped in a `Field`, following
   * `RadioGroup`: both are controls whose label *is* the row, so `Field` would
   * render a second `<label htmlFor>` pointing at the same input and assistive
   * technology would announce the name twice. Wrapping one in a `Field` also trips
   * the spread trap in AGENTS.md §3b — `Field` passes `invalid` to whatever it
   * wraps, and a prop the control does not declare lands on the DOM node, where
   * React rejects it.
   */
  hint?: React.ReactNode;
  /**
   * The longer reasoning, opened from a "Why?" control beside the hint. Same contract
   * as `Field`'s `why`: keep `hint` to one line and put the rationale here.
   */
  why?: React.ReactNode;
  /**
   * Failed validation. Declared for the same reason `Slider` declares it: so the
   * prop is consumed here rather than reaching the `<input>` as an unknown
   * attribute. Rare on a boolean, but a switch that requires a paid plan is one.
   */
  invalid?: boolean;
  /** The visible text, and the control's accessible name. */
  label: React.ReactNode;
  /**
   * Hides the label visually while keeping it as the accessible name, for a
   * switch in a table row that already has a column header.
   */
  labelHidden?: boolean;
  /** Track size. The row's hit target stays 44px regardless. Defaults to `md`. */
  size?: SwitchSize;
  /**
   * Puts the label first and pushes the switch to the far edge, filling the
   * container's width. The layout for a settings list.
   */
  labelFirst?: boolean;
  /** Classes for the label row, for placement. `className` targets the track. */
  rowClassName?: string;
  className?: string;
};

export function Switch({
  label,
  labelHidden = false,
  size,
  labelFirst = false,
  hint,
  why,
  invalid = false,
  disabled = false,
  className,
  rowClassName,
  ...rest
}: SwitchProps) {
  const hintId = useId();
  const hasHint = hint !== undefined;
  const hasWhy = why !== undefined;

  const control = (
    <input
      {...rest}
      type="checkbox"
      aria-describedby={hasHint ? hintId : undefined}
      aria-invalid={invalid || undefined}
      // `role="switch"` so it is announced as on/off rather than as
      // checked/unchecked, which is what the visual actually communicates.
      // The element stays a checkbox, so Space still toggles it and it still
      // posts with a form.
      role="switch"
      disabled={disabled}
      className={cn(track({ size }), className)}
    />
  );

  const text = labelHidden ? (
    <VisuallyHidden>{label}</VisuallyHidden>
  ) : (
    <span className={labelText({ size, disabled })}>{label}</span>
  );

  const row = (
    <label
      className={cn(
        "inline-flex items-center gap-3 min-h-touch py-2",
        // Label first, switch last in the visual order, which is the convention
        // for a settings row: the name on the left, the state on the right.
        labelFirst && !labelHidden && "justify-between w-full",
        disabled ? "cursor-not-allowed" : "cursor-pointer",
        rowClassName,
      )}
    >
      {labelFirst ? (
        <>
          {text}
          {control}
        </>
      ) : (
        <>
          {control}
          {text}
        </>
      )}
    </label>
  );

  // Returned bare when there is no hint, so a switch in a dense row keeps its
  // `inline-flex` box and nothing about existing layouts changes.
  if (!hasHint) {
    return row;
  }

  return (
    // The hint sits outside the `<label>` deliberately. Inside it, the text would
    // become part of the control's accessible name and be read out on every
    // toggle; outside, `aria-describedby` makes it a description, which is
    // announced after the name and only once.
    <div className="flex flex-col gap-1 min-w-0">
      {row}
      <div className="flex flex-wrap items-center gap-x-1">
        <HelpText id={hintId} tone={invalid ? "error" : "muted"}>
          {hint}
        </HelpText>
        {hasWhy ? (
          <Popover
            label="Why this setting matters"
            trigger={
              <Button variant="ghost" size="xs" aria-label="Why this setting matters">
                Why?
              </Button>
            }
          >
            {why}
          </Popover>
        ) : null}
      </div>
    </div>
  );
}
