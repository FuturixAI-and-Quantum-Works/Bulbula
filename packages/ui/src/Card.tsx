import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A raised surface holding related content.
 *
 * Hairline-first: a card is a surface plus a 1px border, and depth is carried by
 * the surface step (a card is lighter than the canvas in light and in dark), not
 * by a shadow stacked on the border. Two depth cues for one plane read as noise,
 * so only `medium` adds a soft shadow, for a card that has to lift off the page.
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
    elevation: {
      /** Resting card. The default, and right for a list of many. */
      flat: "shadow-none",
      /** Kept for existing callers: identical to `flat`, since a hairline is the resting state. */
      low: "shadow-none",
      medium: "shadow-md",
      /** Recessed, for a well inside another card. */
      sunken: "bg-background-sunken shadow-none border border-border-subtle",
    },
    // Each tone implies a border, so it drops the shadow: a tinted surface with
    // an elevation shadow reads as two competing depth cues.
    tone: {
      default: "",
      accent: "bg-accent-subtle border border-accent-border shadow-none",
      success: "bg-success-subtle border border-success-border shadow-none",
      warning: "bg-warning-subtle border border-warning-border shadow-none",
      danger: "bg-danger-subtle border border-danger-border shadow-none",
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
    elevation: "low",
    tone: "default",
    interactive: false,
    selected: false,
  },
});

export type CardPadding = NonNullable<VariantProps<typeof card>["padding"]>;
export type CardElevation = NonNullable<VariantProps<typeof card>["elevation"]>;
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
  elevation,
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
      className={cn(card({ padding, elevation, tone, interactive, selected }), className)}
    >
      {children}
    </Element>
  );
}
