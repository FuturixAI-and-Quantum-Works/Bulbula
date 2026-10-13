import { cva } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A change against a previous period: an arrow, and the amount.
 *
 * Direction and sentiment are separate on purpose. Calls going up is good; failed
 * calls going up is not. So `direction` says which way the number moved, which
 * picks the arrow, and `sentiment` says whether that is good, which picks the
 * colour. The amount is always text, so the chip survives without colour vision.
 */

const chip = cva(
  [
    "inline-flex items-center gap-1 shrink-0 whitespace-nowrap",
    "rounded-xs px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums",
  ],
  {
    variants: {
      sentiment: {
        good: "bg-success-subtle text-success-foreground",
        bad: "bg-danger-subtle text-danger-foreground",
        neutral: "bg-neutral-subtle text-neutral-foreground",
      },
    },
    defaultVariants: { sentiment: "neutral" },
  },
);

export type DeltaDirection = "up" | "down" | "flat";
export type DeltaSentiment = "good" | "bad" | "neutral";

export type DeltaChipProps = {
  /** The amount, already formatted and signed: "+12%", "-3 pts", "New". */
  children: React.ReactNode;
  direction: DeltaDirection;
  /** Whether this movement is good news. Defaults to neutral. */
  sentiment?: DeltaSentiment;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

/** Triangles point along the arrow; `flat` is a bar. Inline, like `Dialog`'s close glyph. */
function Arrow({ direction }: { direction: DeltaDirection }) {
  return (
    <svg viewBox="0 0 8 8" className="size-2 shrink-0" fill="currentColor" aria-hidden="true">
      {direction === "up" ? <path d="M4 1 7.5 6.5h-7z" /> : null}
      {direction === "down" ? <path d="M4 7 .5 1.5h7z" /> : null}
      {direction === "flat" ? <path d="M1 3.25h6v1.5H1z" /> : null}
    </svg>
  );
}

export function DeltaChip({ children, direction, sentiment, className }: DeltaChipProps) {
  return (
    <span className={cn(chip({ sentiment }), className)}>
      <Arrow direction={direction} />
      {children}
    </span>
  );
}
