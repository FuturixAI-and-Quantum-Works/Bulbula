import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A raised surface holding related content.
 *
 * Elevation comes from layered shadows rather than a border, because a border
 * used only to fake depth reads as a hard outline while a two-layer shadow
 * reads as an object sitting above the page. Cards that need a real edge (a
 * selected state, a danger tone) get a border because there the border carries
 * meaning.
 *
 * Padding and radius are chosen so nested corners stay concentric: a `md`
 * padded card at `rounded-lg` (12px) holds an `sm` control at `rounded-sm`
 * (6px), which lands close to the ideal 12 - 12 and reads correctly.
 */

const card = cva("bg-surface rounded-lg min-w-0", {
  variants: {
    padding: {
      none: "p-0",
      sm: "p-3",
      md: "p-4",
      lg: "p-6",
    },
    elevation: {
      /** Resting card. Barely off the page, which is right for a list of many. */
      flat: "shadow-none border border-border-default",
      low: "shadow-sm",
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
     * Hover lift for a card that is itself a link or button. Only the shadow
     * changes, never the position: a card that moves on hover shifts the
     * content around it and makes a dense list feel unstable.
     */
    interactive: {
      true: "cursor-pointer transition-[box-shadow,border-color] duration-instant ease-out shadow-sm hover:shadow-md",
      false: "",
    },
    /** Selected in a list. The border does the work so it survives on any tone. */
    selected: {
      true: "border border-accent shadow-sm",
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
