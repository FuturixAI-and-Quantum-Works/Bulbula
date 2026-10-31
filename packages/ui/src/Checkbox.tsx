"use client";

import { useEffect, useId, useRef } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A real `<input type="checkbox">`, restyled rather than replaced.
 *
 * The input itself carries the visual box via `appearance-none`, instead of being
 * hidden behind a decorative sibling. Tailwind could style a sibling with `peer`,
 * unlike StyleX, but the input keeps painting itself anyway: the box the user
 * clicks is the control, so it cannot desync from the real value, and
 * `:indeterminate` stays plain CSS rather than a prop threaded into a sibling.
 *
 * The glyphs are mask images rather than child elements, because a pseudo-element
 * cannot hold an SVG and a real child would have to be positioned over an input
 * that already paints itself.
 */

/**
 * Check and dash stencils. Only the alpha channel is used, so the `stroke` here
 * is arbitrary and is not a design value: the visible color comes from
 * `after:bg-current` on the pseudo-element.
 *
 * These are passed as custom properties through `style` rather than written into
 * an arbitrary class value, because Tailwind does not decode the `_` that its
 * arbitrary-value syntax requires in place of a space when the value is a
 * `url()`. A class would emit `<svg_xmlns=` and render nothing. Verified by
 * compiling both.
 */
const CHECK_MASK = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M13 4.5 6.5 11.5 3 8' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'/></svg>")`;
const DASH_MASK = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M4 8h8' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round'/></svg>")`;

/**
 * Only the unprefixed `mask-*` properties are written. The prefixed ones would be
 * needed for Safari below 15.4, but `theme.css` is built on `oklch()` and `:has()`,
 * which land in that same version, so the baseline is already above it.
 */
const box = cva(
  [
    "appearance-none m-0 shrink-0 inline-block relative",
    // Square regardless of the surrounding line height.
    "aspect-square",
    "rounded-xs border border-border-strong",
    // Matches the fill below, so the box has no rim of a different color.
    "checked:border-accent-solid indeterminate:border-accent-solid",
    "not-checked:not-indeterminate:not-disabled:hover:border-muted-foreground",
    "bg-surface checked:bg-accent-solid indeterminate:bg-accent-solid",
    "disabled:opacity-45",
    // The glyph inherits this, so one declaration colors both states. Paired with
    // the fill above: `on-accent` is white in light mode and dark ink in dark mode,
    // where the fill is light.
    "text-on-accent",
    // The row owns the cursor, and the box follows it rather than stating it twice.
    "[cursor:inherit]",
    "transition-[background-color,border-color,box-shadow] duration-instant ease-out",
    "outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
    // Centers the box on the first line of the label rather than on the whole
    // block, so a wrapping label still lines up.
    "mt-0.5",
    // The glyph. Hidden until checked by opacity rather than display, so it can
    // fade instead of appearing instantly.
    "after:content-[''] after:absolute after:inset-0",
    "after:[mask-image:var(--voxai-checkbox-check)]",
    "indeterminate:after:[mask-image:var(--voxai-checkbox-dash)]",
    "after:[mask-size:contain] after:[mask-repeat:no-repeat] after:[mask-position:center]",
    "after:bg-current",
    "after:opacity-0 checked:after:opacity-100 indeterminate:after:opacity-100",
    "after:transition-opacity after:duration-fast after:ease-out",
  ],
  {
    variants: {
      size: {
        sm: "size-4",
        md: "size-4.5",
        lg: "size-6",
      },
      invalid: {
        // Thicker as well as red so the state is not carried by hue alone.
        true: "border-2 border-danger",
        false: "",
      },
    },
    defaultVariants: { size: "md", invalid: false },
  },
);

const labelText = cva("select-none", {
  variants: {
    size: {
      sm: "text-body-dense",
      md: "text-body",
      lg: "text-body",
    },
    disabled: {
      true: "text-disabled-foreground",
      false: "text-foreground",
    },
  },
  defaultVariants: { size: "md", disabled: false },
});

export type CheckboxSize = NonNullable<VariantProps<typeof box>["size"]>;

/**
 * The stencils reach CSS as custom properties. Typed as an intersection rather
 * than asserted, because `React.CSSProperties` deliberately has no index
 * signature and a custom property is not one of its keys.
 */
type GlyphStyle = React.CSSProperties & {
  "--voxai-checkbox-check": string;
  "--voxai-checkbox-dash": string;
};

export type CheckboxProps = Omit<
  React.ComponentPropsWithRef<"input">,
  "type" | "size" | "children" | "className" | "style"
> & {
  /** The visible text beside the box, and the control's accessible name. */
  label: React.ReactNode;
  /**
   * A line of explanation under the label, for a choice whose consequence the label
   * cannot carry. Wired to the input as its description, so it is read after the name.
   */
  description?: React.ReactNode;
  /**
   * Keeps the label as the accessible name but removes it from view, for a
   * checkbox in a table row where the column header supplies the visible
   * context. The name is still announced.
   */
  labelHidden?: boolean;
  /** Box size. The row's hit target stays 44px regardless. Defaults to `md`. */
  size?: CheckboxSize;
  /**
   * Neither checked nor unchecked: some but not all of the children below it are
   * selected. Set as a DOM property rather than an attribute, because HTML has
   * no `indeterminate` attribute.
   */
  indeterminate?: boolean;
  /** Failed validation, for a checkbox that must be ticked to continue. */
  invalid?: boolean;
  /** Classes for the label row, for placement. `className` targets the box. */
  rowClassName?: string;
  className?: string;
};

export function Checkbox({
  label,
  description,
  labelHidden = false,
  size,
  indeterminate = false,
  invalid = false,
  disabled = false,
  className,
  rowClassName,
  ...rest
}: CheckboxProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const descriptionId = useId();
  // The description sits inside the `<label>` so a click on it toggles the box, and a
  // label's whole content becomes the accessible name. Naming the input from the label
  // text alone keeps the description out of the name, where it would be read twice.
  const namesFromLabelText = description !== undefined && !labelHidden;

  // `indeterminate` exists only as a DOM property, so React cannot set it from
  // JSX and it has to be written after every render that changes it.
  useEffect(() => {
    const input = inputRef.current;
    if (input !== null) {
      input.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  const glyphStyle: GlyphStyle = {
    "--voxai-checkbox-check": CHECK_MASK,
    "--voxai-checkbox-dash": DASH_MASK,
  };

  return (
    <label
      className={cn(
        // The whole row is the hit target, since a `<label>` forwards its clicks
        // to the control. 44px tall even when the box itself is 16px, which is
        // what makes a dense checkbox list usable with a finger.
        //
        // Top-aligned rather than centered: a label that wraps to two lines should
        // keep the box beside its first line, not floating in the middle.
        "inline-flex items-start gap-3 min-h-touch py-2",
        disabled ? "cursor-not-allowed" : "cursor-pointer",
        rowClassName,
      )}
    >
      <input
        {...rest}
        ref={inputRef}
        type="checkbox"
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-labelledby={namesFromLabelText ? labelId : rest["aria-labelledby"]}
        aria-describedby={
          description === undefined
            ? rest["aria-describedby"]
            : [rest["aria-describedby"], descriptionId].filter(Boolean).join(" ")
        }
        style={glyphStyle}
        className={cn(box({ size, invalid }), className)}
      />
      <span className="flex min-w-0 flex-col">
        {labelHidden ? (
          <VisuallyHidden>{label}</VisuallyHidden>
        ) : (
          <span id={labelId} className={labelText({ size, disabled })}>
            {label}
          </span>
        )}
        {description === undefined ? null : (
          <span
            id={descriptionId}
            // Muted even when the box is disabled: a disabled description is still
            // the explanation of why, and greying it would hide that too.
            className="text-body-dense text-muted-foreground"
          >
            {description}
          </span>
        )}
      </span>
    </label>
  );
}
