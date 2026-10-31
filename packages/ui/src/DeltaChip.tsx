import {
  ArrowDownRight01Icon,
  ArrowUpRight01Icon,
  MinusSignIcon,
} from "@hugeicons/core-free-icons";
import { cva } from "class-variance-authority";
import { cn } from "./cn";
import { Icon, type IconSvgElement } from "./Icon";

/**
 * A change against a previous period: an arrow, and the amount, in plain colored text.
 *
 * Direction and sentiment are separate on purpose. Calls going up is good; failed
 * calls going up is not. So `direction` says which way the number moved, which
 * picks the arrow, and `sentiment` says whether that is good, which picks the
 * colour. The amount is always text, so the chip survives without colour vision.
 *
 * It draws no fill or border: it sits beside a large figure, where a tinted box would
 * compete with the number. A neutral change is muted rather than a status color.
 */

const chip = cva(
  "inline-flex items-center gap-1 shrink-0 whitespace-nowrap font-sans text-caption font-medium tabular-nums",
  {
    variants: {
      sentiment: {
        good: "text-success-foreground",
        bad: "text-danger-foreground",
        neutral: "text-muted-foreground",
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

const arrow = {
  up: ArrowUpRight01Icon,
  down: ArrowDownRight01Icon,
  flat: MinusSignIcon,
} satisfies Record<DeltaDirection, IconSvgElement>;

export function DeltaChip({ children, direction, sentiment, className }: DeltaChipProps) {
  return (
    <span className={cn(chip({ sentiment }), className)}>
      <Icon icon={arrow[direction]} size="sm" />
      {children}
    </span>
  );
}
