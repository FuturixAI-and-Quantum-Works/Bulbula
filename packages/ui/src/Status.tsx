import {
  Alert02Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { Icon, type IconSvgElement } from "./Icon";

/**
 * A state, as an icon followed by its name.
 *
 * The single status mark. A call, a campaign, an agent, a knowledge base and a
 * provider credential all have a state, and they all say it the same way, so a
 * list of mixed records can be scanned by shape and colour and read by text when
 * neither is enough. The word is required and the mark is never a bare colour: a
 * tone is told apart by its glyph (a tick, a cross, a triangle) as well as its hue.
 *
 * It replaces a tinted, bordered `Badge` for this job. A badge beside a status
 * word gave every table row two competing marks of equal weight; one icon and one
 * word does not. `Badge` stays for counts and tags, which are not states.
 *
 * A live call is the exception to the icon: its mark is a pulsing teal dot, and it is
 * the only status that moves.
 */

/** The tones that show an icon. `live` shows a dot, so it has neither entry. */
type IconStatusTone = Exclude<StatusTone, "live">;

/** The icon's colour: the tone's foreground step, which holds contrast on any surface. */
const iconTone = {
  neutral: "text-neutral-foreground",
  success: "text-success-foreground",
  warning: "text-warning-foreground",
  danger: "text-danger-foreground",
  info: "text-info-foreground",
} satisfies Record<IconStatusTone, string>;

/** What each tone shows by default. A caller passes `icon` for a more specific glyph. */
const toneIcon = {
  neutral: CircleIcon,
  success: CheckmarkCircle02Icon,
  warning: Alert02Icon,
  danger: CancelCircleIcon,
  info: InformationCircleIcon,
} satisfies Record<IconStatusTone, IconSvgElement>;

const dot = cva("shrink-0 rounded-full", {
  variants: {
    tone: {
      neutral: "bg-subtle-foreground",
      success: "bg-success",
      warning: "bg-warning",
      danger: "bg-danger",
      info: "bg-info",
      // A live call. Teal, so in-progress is never the colour of success or failure.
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
  /** What the mark means. Defaults to neutral, for "draft" and "idle". */
  tone?: StatusTone;
  size?: StatusSize;
  /**
   * Replaces the tone's glyph, for a state with a more specific one: a clock for
   * "Queued", a phone for "Ringing". Ignored while the mark is a dot.
   */
  icon?: IconSvgElement;
  /**
   * Swaps the icon for a pulsing dot, for a state that is still happening. Defaults on
   * for `live`. Respects reduced motion: the ring stops and the dot stays.
   */
  pulse?: boolean;
  /** The state's name. Required content: the mark alone is not accessible. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Status({
  tone = "neutral",
  size = "md",
  icon,
  pulse,
  className,
  children,
  ...rest
}: StatusProps) {
  const isPulsing = pulse ?? tone === "live";

  return (
    <span {...rest} className={cn("inline-flex items-center gap-2 min-w-0", className)}>
      {/*
        A live call always shows its dot, still when `pulse` is off, so it never falls
        back to a generic circle that reads as "idle".
      */}
      {tone === "live" || isPulsing ? (
        <span aria-hidden="true" className="relative inline-flex shrink-0">
          <span className={dot({ tone, size })} />
          {isPulsing ? (
            // A ring that grows and fades from behind the dot.
            <span
              className={cn(
                dot({ tone, size }),
                "absolute inset-0 animate-ping animation-duration-[var(--transition-duration-pulse)] motion-reduce:hidden",
              )}
            />
          ) : null}
        </span>
      ) : (
        <Icon
          icon={icon ?? toneIcon[tone]}
          size={size === "sm" ? "xs" : "sm"}
          className={iconTone[tone]}
        />
      )}
      <span className={label({ size })}>{children}</span>
    </span>
  );
}
