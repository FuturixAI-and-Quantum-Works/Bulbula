import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A glyph in a small round disc, at the head of a row or a card.
 *
 * Names what a block is about at a glance: the job a provider does, the kind of thing a
 * tile counts. The tone is a hint and never the only channel, since the disc always sits
 * beside a title that says the same thing in words. Decorative, so it is hidden from
 * assistive technology. The `warning` tone says "this is the one that needs you".
 */

const circle = cva(
  "inline-flex shrink-0 items-center justify-center rounded-full border size-9 [&_svg]:size-5",
  {
    variants: {
      tone: {
        neutral: "bg-surface-selected border-transparent text-foreground",
        warning: "bg-warning-subtle border-warning-border text-warning-foreground",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type IconCircleTone = NonNullable<VariantProps<typeof circle>["tone"]>;

export type IconCircleProps = {
  /** The glyph, as an `Icon`. */
  icon: React.ReactNode;
  tone?: IconCircleTone;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function IconCircle({ icon, tone, className }: IconCircleProps) {
  return (
    <span aria-hidden="true" className={cn(circle({ tone }), className)}>
      {icon}
    </span>
  );
}
