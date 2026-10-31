import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A glyph in a round, tinted disc: the mark at the head of a message about how
 * something went, such as a failed page or a toast.
 *
 * The tone is a hint and never the only channel. The disc always sits beside a title
 * that says what happened, and the glyph (a triangle, a tick) carries the severity by
 * shape. Decorative, so it is hidden from assistive technology.
 *
 * Two sizes: `md` heads a page-sized message, `sm` heads a toast or any one-line
 * notice. `EmptyState` draws a smaller square tile for the same job inside a centred
 * block; this one is for a left-aligned header, where a circle sits beside the title.
 */

const disc = cva("inline-flex shrink-0 items-center justify-center rounded-full border", {
  variants: {
    tone: {
      neutral: "bg-surface border-border-default text-foreground",
      success: "bg-success-subtle border-success-border text-success-foreground",
      danger: "bg-danger-subtle border-danger-border text-danger-foreground",
      warning: "bg-warning-subtle border-warning-border text-warning-foreground",
      info: "bg-info-subtle border-info-border text-info-foreground",
    },
    size: {
      sm: "size-8 [&_svg]:size-4",
      md: "size-12 [&_svg]:size-6",
    },
  },
  defaultVariants: { tone: "neutral", size: "md" },
});

export type IconDiscProps = VariantProps<typeof disc> & {
  /** The glyph. */
  icon: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function IconDisc({ icon, tone, size, className }: IconDiscProps) {
  return (
    <span aria-hidden="true" className={cn(disc({ tone, size }), className)}>
      {icon}
    </span>
  );
}
