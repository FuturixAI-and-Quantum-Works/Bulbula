import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * An indeterminate loading indicator.
 *
 * `label` reaches the accessible output by default. A spinner with no accessible
 * name announces as nothing at all, leaving a screen reader user with silence
 * while the app is busy. When it sits inside a control that already announces its
 * own busy state, pass `decorative` so it does not double-announce.
 */

const spinner = cva(
  "inline-block shrink-0 animate-spin animation-duration-[var(--transition-duration-spin)]",
  {
    variants: {
      size: {
        sm: "size-4",
        md: "size-5",
        lg: "size-6",
      },
      tone: {
        // Inherits the surrounding text color, so it works on any surface without
        // the caller thinking about it.
        current: "text-current",
        accent: "text-accent",
        muted: "text-muted-foreground",
      },
    },
    defaultVariants: { size: "md", tone: "current" },
  },
);

export type SpinnerSize = NonNullable<VariantProps<typeof spinner>["size"]>;
export type SpinnerTone = NonNullable<VariantProps<typeof spinner>["tone"]>;

export type SpinnerProps = VariantProps<typeof spinner> & {
  /**
   * What is loading, announced to assistive technology. Prefer something
   * specific: "Loading call history" tells a screen reader user what to expect.
   */
  label?: string;
  /**
   * Suppresses the accessible name, for a spinner inside a control that already
   * communicates its own busy state.
   */
  decorative?: boolean;
  className?: string;
};

export function Spinner({
  size,
  tone,
  label = "Loading",
  decorative = false,
  className,
}: SpinnerProps) {
  return (
    <svg
      className={cn(spinner({ size, tone }), className)}
      viewBox="0 0 24 24"
      fill="none"
      role={decorative ? "presentation" : "status"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
    >
      {/* The unfilled ring. */}
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      {/* The moving arc. */}
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
