import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A flat container for one group of related content: a surface and a 1px hairline.
 *
 * There is no shadow and no shadow variant. A shadow stacked on a border is two depth
 * cues for one plane, so depth comes from the surface step alone (a card is lighter
 * than the canvas in light and in dark). Something that has to float above the page is
 * a menu or a dialog, not a card.
 *
 * Padding and radius move together so nested corners stay concentric. The roomy card
 * (24px padding, 24px radius) is the default. The dense card (16px padding, 16px
 * radius) is for stat tiles and list containers, where a 24px radius would eat the
 * corners of what it holds.
 */

const card = cva("bg-surface min-w-0 border border-border-default", {
  variants: {
    padding: {
      none: "p-0 rounded-xl",
      sm: "p-3 rounded-lg",
      /** The dense card. */
      md: "p-4 rounded-lg",
      /** The roomy card, and the default. */
      lg: "p-6 rounded-xl",
      /** The standalone message card: a page that is one thing to read and act on. */
      xl: "p-10 rounded-2xl",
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
      /** A panel of calls in progress: the surface stays, only the hairline turns teal. */
      live: "border-live-border",
      /**
       * A card on the ordinary surface with only its edge in the warning colour: the one
       * card in a set that needs action, where the others are fine. `warning` tints the
       * whole card, which is too loud for a card that holds a list of working rows.
       */
      attention: "border-warning-border",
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
    padding: "lg",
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
