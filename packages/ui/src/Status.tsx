import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A state, as a coloured dot followed by its name.
 *
 * The single status mark. A call, a campaign, an agent, a knowledge base and a
 * provider credential all have a state, and they all say it the same way, so a
 * list of mixed records can be scanned by dot colour alone and read by text when
 * the colour is not enough. The text is required: a dot is never the only channel.
 *
 * It replaces a tinted, bordered `Badge` for this job. A badge beside a status
 * word gave every table row two competing marks of equal weight; one dot and one
 * word does not. `Badge` stays for counts and tags, which are not states.
 */

const dot = cva("shrink-0 rounded-full", {
  variants: {
    tone: {
      neutral: "bg-subtle-foreground",
      success: "bg-success",
      warning: "bg-warning",
      danger: "bg-danger",
      info: "bg-info",
      // A live call. Blue rather than red, so in-progress and failed are never one
      // colour in a list.
      live: "bg-live",
    },
    size: {
      sm: "size-1.5",
      md: "size-2",
    },
  },
  defaultVariants: { tone: "neutral", size: "md" },
});

const label = cva("font-medium leading-none whitespace-nowrap text-foreground", {
  variants: {
    size: {
      sm: "text-xs",
      md: "text-sm",
    },
  },
  defaultVariants: { size: "md" },
});

export type StatusTone = NonNullable<VariantProps<typeof dot>["tone"]>;
export type StatusSize = NonNullable<VariantProps<typeof dot>["size"]>;

export type StatusProps = Omit<React.HTMLAttributes<HTMLSpanElement>, "className" | "color"> & {
  /** What the dot means. Defaults to neutral, for "draft" and "idle". */
  tone?: StatusTone;
  size?: StatusSize;
  /**
   * Pulses the dot, for a state that is still happening. Defaults on for `live`.
   * Respects reduced motion through the theme's global rule.
   */
  pulse?: boolean;
  /** The state's name. Required content: the dot alone is not accessible. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Status({
  tone = "neutral",
  size,
  pulse,
  className,
  children,
  ...rest
}: StatusProps) {
  const isPulsing = pulse ?? tone === "live";
  return (
    <span {...rest} className={cn("inline-flex items-center gap-2 min-w-0", className)}>
      <span aria-hidden="true" className={cn(dot({ tone, size }), isPulsing && "animate-pulse")} />
      <span className={label({ size })}>{children}</span>
    </span>
  );
}
