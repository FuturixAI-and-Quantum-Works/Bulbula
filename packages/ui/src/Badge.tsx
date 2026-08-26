import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A small label for status, counts, and categories.
 *
 * Every tone pairs a tinted background with a border and darker text rather
 * than relying on fill color alone. That is not decoration: a call status
 * badge is often the only signal distinguishing a completed call from a failed
 * one in a long list, and color alone fails for a colorblind user and on a
 * washed-out display. Callers should still pass distinct text per status.
 */

const badge = cva(
  [
    "inline-flex items-center gap-1",
    "font-sans font-medium leading-none",
    "border whitespace-nowrap",
    // Keeps a badge from stretching to fill a flex parent.
    "shrink-0",
  ],
  {
    variants: {
      size: {
        sm: "text-2xs py-1 px-2 rounded-xs",
        md: "text-xs py-1 px-2 rounded-sm",
      },
      tone: {
        neutral: "bg-neutral-subtle border-neutral-border text-neutral-foreground",
        accent: "bg-accent-subtle border-accent-border text-accent-foreground",
        success: "bg-success-subtle border-success-border text-success-foreground",
        warning: "bg-warning-subtle border-warning-border text-warning-foreground",
        danger: "bg-danger-subtle border-danger-border text-danger-foreground",
        info: "bg-info-subtle border-info-border text-info-foreground",
      },
      /** Pill shape, for counts and tags rather than status. */
      pill: {
        true: "rounded-full",
        false: "",
      },
    },
    defaultVariants: { size: "md", tone: "neutral", pill: false },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badge>["tone"]>;
export type BadgeSize = NonNullable<VariantProps<typeof badge>["size"]>;

/**
 * Solid fill, for a badge that has to win attention against a busy row.
 *
 * A separate map rather than a `cva` variant because it replaces the tone's
 * tint, border, and text color together, and expressing that as compound
 * variants would be six entries saying the same thing.
 */
const solidTone = {
  neutral: "bg-neutral-solid text-on-neutral",
  accent: "bg-accent-solid text-on-accent",
  success: "bg-success-solid text-on-success",
  warning: "bg-warning-solid text-on-warning",
  danger: "bg-danger-solid text-on-danger",
  info: "bg-info-solid text-on-info",
} satisfies Record<BadgeTone, string>;

export type BadgeProps = Omit<React.HTMLAttributes<HTMLSpanElement>, "className" | "color"> &
  Omit<VariantProps<typeof badge>, "tone"> & {
    /**
     * Declared here rather than taken from `VariantProps`, which widens every
     * variant to include `null`. `tone` indexes the solid map, so a null would
     * be an invalid key rather than a harmless "unset".
     */
    tone?: BadgeTone;
    /** Solid fill instead of a subtle tint. */
    solid?: boolean;
    /** An icon or dot rendered before the label. */
    startIcon?: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Badge({
  tone = "neutral",
  size,
  solid = false,
  pill,
  startIcon,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      {...rest}
      className={cn(
        badge({ size, tone, pill }),
        // Each entry carries its fill *and* its ink, because the correct ink
        // differs per tone: white on teal, dark on amber. A single `text-on-solid`
        // for all six is what made the solid amber badge 2.57:1.
        solid && ["border-transparent", solidTone[tone]],
        className,
      )}
    >
      {startIcon}
      {children}
    </span>
  );
}
