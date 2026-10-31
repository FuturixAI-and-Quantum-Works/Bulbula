import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A small shaded pill that labels a state, a count or a category.
 *
 * Every tone pairs a tinted fill with a border and darker text rather than relying on
 * fill color alone. That is not decoration: a status badge is often the only signal
 * distinguishing a completed call from a failed one in a long list, and color alone
 * fails for a colorblind user and on a washed-out display. Callers still pass distinct
 * text per status, and a call status also carries an icon (`Status` does this).
 *
 * The pill carries the same lit top edge and dark bottom edge as a secondary button, so
 * a badge reads as a small tactile object and a card stays flat. Do not use a badge as a
 * button.
 */

const badge = cva(
  [
    "inline-flex items-center gap-1 shrink-0",
    "font-sans font-medium whitespace-nowrap",
    "rounded-pill border shadow-button-secondary",
    // An `Icon` in the badge is 14px, a half step above the 12px label, so the glyph
    // holds its weight beside the text.
    "[&_svg]:size-3.5 [&_svg]:shrink-0",
  ],
  {
    variants: {
      size: {
        sm: "h-5 px-2 text-2xs",
        md: "h-6 px-2.5 text-caption",
      },
      tone: {
        neutral: "bg-neutral-subtle border-neutral-border text-neutral-foreground",
        accent: "bg-accent-subtle border-accent-border text-accent-foreground",
        /** The agent speaking: saffron. */
        voice: "bg-voice-subtle border-voice-border text-voice-foreground",
        success: "bg-success-subtle border-success-border text-success-foreground",
        warning: "bg-warning-subtle border-warning-border text-warning-foreground",
        danger: "bg-danger-subtle border-danger-border text-danger-foreground",
        info: "bg-info-subtle border-info-border text-info-foreground",
        /** A call in progress: teal. */
        live: "bg-live-subtle border-live-border text-live-foreground",
      },
      /** An identifier in a chip, such as the name of a tool: mono, so it reads as a name. */
      mono: {
        true: "font-mono tabular-nums",
        false: "",
      },
    },
    defaultVariants: { size: "md", tone: "neutral", mono: false },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badge>["tone"]>;
export type BadgeSize = NonNullable<VariantProps<typeof badge>["size"]>;

/**
 * Solid fill, for a badge that has to win attention against a busy row.
 *
 * A separate map rather than a `cva` variant because it replaces the tone's
 * tint, border, and text color together, and expressing that as compound
 * variants would be one entry per tone saying the same thing.
 */
const solidTone = {
  neutral: "bg-neutral-solid text-on-neutral",
  accent: "bg-accent-solid text-on-accent",
  voice: "bg-voice-solid text-on-voice",
  success: "bg-success-solid text-on-success",
  warning: "bg-warning-solid text-on-warning",
  danger: "bg-danger-solid text-on-danger",
  info: "bg-info-solid text-on-info",
  // There is no live fill with its own ink, so the pair is the tone's foreground
  // step and its wash, which is dark on light in one theme and the reverse in the other.
  live: "bg-live-foreground text-live-subtle",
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
  mono,
  solid = false,
  startIcon,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      {...rest}
      className={cn(
        badge({ size, tone, mono }),
        // Each entry carries its fill *and* its ink, because the correct ink
        // differs per tone: white on teal, dark on amber. A single `text-on-solid`
        // for all of them is what made the solid amber badge 2.57:1.
        solid && ["border-transparent", solidTone[tone]],
        className,
      )}
    >
      {startIcon}
      {children}
    </span>
  );
}
