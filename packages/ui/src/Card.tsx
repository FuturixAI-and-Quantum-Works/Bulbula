import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A raised surface holding related content.
 *
 * Hairline-first: a card is a surface plus a 1px border, and depth is carried by
 * the surface step (a card is lighter than the canvas in light and in dark), not
 * by a shadow stacked on the border. There is no shadow variant; something that
 * must float above the page is a menu or a dialog, not a card.
 *
 * Padding and radius are chosen so nested corners stay concentric: a `md`
 * padded card at `rounded-lg` (18px) holds a control at `rounded-md` (10px),
 * which reads as one family.
 */

const card = cva("bg-surface rounded-lg min-w-0 border border-border-default", {
  variants: {
    padding: {
      none: "p-0",
      sm: "p-3",
      md: "p-4",
      lg: "p-6",
    },
    // Two surfaces, and only two: a hairline card and a sunken well. A third
    // "raised" step is how a page ends up with five competing depths.
    variant: {
      /** The one card: a surface and a hairline. */
      default: "",
      /** Recessed, for a well inside another card or a quiet group on the canvas. */
      sunken: "bg-background-sunken border-border-subtle",
    },
    tone: {
      default: "",
      accent: "bg-accent-subtle border-accent-border",
      success: "bg-success-subtle border-success-border",
      warning: "bg-warning-subtle border-warning-border",
      danger: "bg-danger-subtle border-danger-border",
    },
    /**
     * Hover feedback for a card that is itself a link or button. Only the border
     * darkens, never the position: a card that moves on hover shifts the
     * content around it and makes a dense list feel unstable.
     */
    interactive: {
      true: "cursor-pointer transition-[background-color,border-color] duration-instant ease-out hover:border-border-strong",
      false: "",
    },
    /** Selected in a list. The ink border does the work so it survives on any tone. */
    selected: {
      true: "border-accent",
      false: "",
    },
  },
  defaultVariants: {
    padding: "md",
    variant: "default",
    tone: "default",
    interactive: false,
    selected: false,
  },
});

export type CardPadding = NonNullable<VariantProps<typeof card>["padding"]>;
export type CardVariant = NonNullable<VariantProps<typeof card>["variant"]>;
export type CardTone = NonNullable<VariantProps<typeof card>["tone"]>;

/**
 * Attributes are typed against `HTMLElement` rather than a concrete element so
 * `as` stays sound, since handler parameters are checked contravariantly.
 */
export type CardProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> &
  VariantProps<typeof card> & {
    as?: "div" | "section" | "article" | "aside" | "li";
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Card({
  as: Element = "div",
  padding,
  variant,
  tone,
  interactive,
  selected,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <Element
      {...rest}
      className={cn(card({ padding, variant, tone, interactive, selected }), className)}
    >
      {children}
    </Element>
  );
}
