import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * The only place an icon is rendered.
 *
 * Hugeicons ships one component plus icon data instead of a component per icon,
 * so without this every call site repeats the same wiring. Three parts of that
 * wiring fail invisibly, and each is explained where it is handled below:
 * sizing, the accessible name, and the stroke.
 *
 * Size defaults to `1em`, so an icon inline with text matches that text and stays
 * matched when the text size changes. The fixed steps are for icons that are not
 * inline with text: a nav rail glyph, a card action, an empty-state illustration.
 */

const icon = cva(
  [
    // Never shrink in a flex row. An icon squashed to a sliver next to a long
    // label is the most common icon bug in a constrained layout.
    "shrink-0",
    // Inherits the parent's color, so a `Button` variant or a hover state on a
    // `NavItem` carries the icon with it and no caller passes a color.
    "text-current",
    // Drops the icon onto the text baseline. `vertical-align: baseline` puts it on
    // the bottom of the line box instead, which is why an untreated inline icon
    // rides visibly high beside its label.
    //
    // The bracket-plus-`var()` form, because `align-*` has no shorthand for a
    // theme value: `align-(--token)` compiles to nothing. Verified.
    "inline-block align-[var(--spacing-icon-baseline-shift)]",
  ],
  {
    variants: {
      /**
       * `inline` is the default and the one to reach for: the icon takes the
       * surrounding text's size. The rest are for icons that are not inline with
       * text and need a size of their own.
       */
      size: {
        inline: "size-icon-inline",
        xs: "size-3",
        sm: "size-4",
        md: "size-5",
        lg: "size-6",
        xl: "size-8",
        /** Empty states and other places an icon is the main visual. */
        display: "size-12",
      },
    },
    defaultVariants: { size: "inline" },
  },
);

export type IconSize = NonNullable<VariantProps<typeof icon>["size"]>;

/**
 * Re-exported so a feature file can type an icon it takes as a prop without
 * importing from `@hugeicons/react` directly. That keeps the icon library a
 * detail of this file, which is what makes it replaceable.
 */
export type { IconSvgElement };

export type IconProps = Omit<
  React.ComponentPropsWithoutRef<typeof HugeiconsIcon>,
  // Each of these is either owned by this component or a way to smuggle a design
  // value past the token rules. `size`, `width`, and `height` are sizing, which is
  // the `size` variant's job; `color` is inherited from the parent so a button or
  // nav item carries its icon with it.
  | "icon"
  | "size"
  | "width"
  | "height"
  | "className"
  | "strokeWidth"
  | "absoluteStrokeWidth"
  | "color"
> &
  VariantProps<typeof icon> & {
    /** Icon data, imported from `@hugeicons/core-free-icons`. */
    icon: IconSvgElement;
    /**
     * An accessible name, for the rare icon carrying meaning no nearby text
     * repeats, like a bare status glyph in a table cell. Leave it off for anything
     * beside a label, which is nearly always the right answer: an icon that names
     * itself next to text saying the same thing makes a screen reader announce the
     * item twice.
     */
    label?: string;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

/**
 * Stroke weight, and the reason one is passed at all: the component emits no
 * `stroke` attribute unless it receives a width, so leaving this off renders the
 * outline set with no outline.
 *
 * Lighter than the 2 the set is drawn at: 1.5, the stroke ElevenLabs' interface
 * icons use, so a glyph reads as a hairline drawing beside 14px type rather than
 * as a bolder mark than the label it sits with.
 *
 * `absoluteStrokeWidth` is deliberately not set. It exists to rescale the stroke
 * against Hugeicons' own `size`, and since sizing here is a CSS class, `size`
 * stays at its 24 default and the rescale would always be a no-op. The stroke
 * scales with the box through the SVG viewport instead, which is what keeps a
 * `size-3` icon and a `size-8` icon optically consistent.
 */
const STROKE_WIDTH = 1.5;

export function Icon({ icon: glyph, size, label, className, ...rest }: IconProps) {
  return (
    <HugeiconsIcon
      {...rest}
      icon={glyph}
      // Removes the `width`/`height` attributes the component otherwise always
      // emits, defaulting to 24. They hardcode a design value, they are invisible
      // to the token lint rules, and they beat the class, so the class would
      // silently do nothing. Hugeicons' own `size` prop cannot achieve this: it
      // has a default and only replaces the numbers. So these go through as SVG
      // attributes instead. Verified by rendering the output both ways.
      width={undefined}
      height={undefined}
      strokeWidth={STROKE_WIDTH}
      role={label === undefined ? undefined : "img"}
      aria-hidden={label === undefined ? true : undefined}
      aria-label={label}
      className={cn(icon({ size }), className)}
    />
  );
}
