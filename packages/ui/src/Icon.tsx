import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * The only place an icon is rendered.
 *
 * ## Why this wrapper exists rather than using `HugeiconsIcon` directly
 *
 * Hugeicons ships one component plus icon data, rather than a component per
 * icon, so every call site would otherwise repeat the same wiring. Three parts of
 * that wiring are easy to get wrong and invisible when you do:
 *
 * 1. **`size` renders as raw `width` and `height` attributes.** Passing `size={20}`
 *    puts a literal pixel value in the markup at every call site, which is exactly
 *    the hardcoded design value the token rules exist to prevent — and being an
 *    attribute rather than a class, no lint rule catches it. Worse, the attributes
 *    beat the class, so a caller who passes both silently gets the attribute.
 *    Sizing here is a class from a scale, with the attributes removed outright.
 * 2. **An icon is decorative by default, and almost always should be.** An icon
 *    next to a label that also announces itself makes a screen reader read every
 *    item twice. So `aria-hidden` is the default and a name is opt-in.
 * 3. **No stroke is drawn unless `strokeWidth` is passed.** The component only
 *    emits `stroke` when it receives a width, so omitting it renders the outline
 *    icons with no outline. Confirmed by rendering both ways.
 *
 * ## Sizing
 *
 * `1em` is the default, so an icon inline with text matches that text's size
 * automatically and stays matched when the text size changes. The fixed steps are
 * for icons that are not inline with text: a nav rail glyph, a card action, an
 * empty-state illustration.
 */

const icon = cva(
  [
    // Never shrink in a flex row. An icon squashed to a sliver next to a long
    // label is the most common icon bug in a constrained layout.
    "shrink-0",
    // Inherits the parent's color, so a `Button` variant or a hover state on a
    // `NavItem` carries the icon with it and no caller passes a color.
    "text-current",
    // Sits on the text baseline rather than the bottom of the line box, which is
    // where `vertical-align: baseline` puts it and is why an untreated inline icon
    // rides visibly high beside its label.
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
     * An accessible name, for the rare icon that carries meaning no nearby text
     * repeats — a bare status glyph in a table cell, for instance. Leave it off
     * for anything beside a label, which is nearly always the right answer: an
     * icon that names itself next to text that says the same thing makes a screen
     * reader announce the item twice.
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
 * Slightly lighter than the 2 the set is drawn at, because these sit next to text
 * at 400–500 weight and a 2px stroke reads heavier than the type beside it.
 *
 * `absoluteStrokeWidth` is deliberately not set. It exists to rescale the stroke
 * against Hugeicons' own `size`, and since sizing here is a CSS class, `size`
 * stays at its 24 default and the rescale would always be a no-op. The stroke
 * scales with the box through the SVG viewport instead, which is what keeps a
 * `size-3` icon and a `size-8` icon optically consistent.
 */
const STROKE_WIDTH = 1.8;

export function Icon({ icon: glyph, size, label, className, ...rest }: IconProps) {
  return (
    <HugeiconsIcon
      {...rest}
      icon={glyph}
      // Removes the `width`/`height` attributes the component otherwise always
      // emits, defaulting to 24. They are a hardcoded design value and they beat
      // the class, so the class would silently do nothing. Passing Hugeicons'
      // own `size` prop cannot achieve this — it has a default and only replaces
      // the numbers — so these go through as SVG attributes instead. Verified by
      // rendering the output both ways.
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
