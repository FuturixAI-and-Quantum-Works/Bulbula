"use client";

import { cn } from "./cn";

/**
 * A horizontal bar showing how far through something is.
 *
 * Used for a campaign's progress through its contact list. Deliberately supports
 * **several segments in one track**, because a campaign is not one number: of 34
 * contacts, 11 are done, 3 are dialling, 4 failed and 16 are waiting, and four
 * separate bars make that harder to read than one divided track. The segments also
 * sum to a whole that means something (the total contact count), which is what makes
 * a stacked bar honest here rather than decorative.
 *
 * ## Why color is never the only channel
 *
 * A stacked bar distinguishes its segments by fill, which fails outright for a
 * colorblind user and on a washed-out display. So `ProgressBar` is built to be
 * captioned: each segment carries a `label` that becomes its `title` and its part of
 * the accessible description, and callers are expected to render a legend beside it.
 * `AGENTS.md` §8 is the general rule; this is the component where it is easiest to
 * get wrong.
 *
 * ## Why the widths are inline styles
 *
 * The segment widths are computed from data at runtime, which is exactly the case the
 * `design-tokens/no-inline-style-values` rule allows: percentages carry no design
 * decision. A Tailwind class cannot express "32.35%" without an arbitrary value, and
 * the scanner could not see it anyway since the number does not appear in the source.
 */

/** One filled part of the track. */
export type ProgressSegment = {
  /** How many units this segment covers, in the same unit as `total`. */
  value: number;
  /**
   * What this segment counts, for the accessible description and the hover title.
   * Required: an unlabelled segment is a colored stripe with no meaning attached.
   */
  label: string;
  /**
   * Which meaning the segment carries. Named for the state rather than the color, so
   * a theme change moves every bar at once.
   */
  tone: ProgressTone;
  /**
   * Marks work in flight, which is drawn with a moving stripe as well as a fill so
   * "3 calls ringing right now" is distinguishable from "3 calls finished" without
   * relying on hue.
   */
  active?: boolean;
};

export type ProgressTone = "accent" | "success" | "warning" | "danger" | "neutral" | "live";

/**
 * Fills per tone.
 *
 * Written out in full rather than assembled from a prefix and the tone name.
 * `` `bg-${tone}-solid` `` never appears literally in the source, so Tailwind's
 * scanner would emit no CSS for any of them and every segment would render
 * transparent, the trap `AGENTS.md` §3 describes, which has already removed a
 * slider's entire fill in this repo.
 */
const toneFill = {
  accent: "bg-accent-solid",
  success: "bg-success-solid",
  warning: "bg-warning-solid",
  danger: "bg-danger-solid",
  neutral: "bg-neutral-solid",
  // Work in flight, the same teal as a live call and `Status`'s `live` dot.
  live: "bg-live",
} satisfies Record<ProgressTone, string>;

export type ProgressBarProps = {
  /**
   * The segments, in the order they should be laid out. Their values need not sum to
   * `total`: whatever is left over stays as visible track, which is what makes
   * "16 still to go" legible as empty space rather than requiring its own segment.
   */
  segments: readonly ProgressSegment[];
  /** The whole the segments are parts of. A zero or negative total renders an empty track. */
  total: number;
  /**
   * What the bar as a whole measures, for assistive technology, for example
   * "Campaign progress". Required for the same reason `Table` requires a caption.
   */
  label: string;
  /**
   * A thicker track, for a bar that is the main content of a panel rather than a row.
   * `lg` is for the one bar that is the point of a page, such as a campaign's progress.
   */
  size?: "sm" | "md" | "lg";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const trackHeight = {
  sm: "h-1",
  md: "h-2",
  lg: "h-3.5",
} satisfies Record<NonNullable<ProgressBarProps["size"]>, string>;

export function ProgressBar({ segments, total, label, size = "md", className }: ProgressBarProps) {
  const safeTotal = total > 0 ? total : 0;

  // Only segments that would actually paint. A zero-value segment contributes nothing
  // visually but would still appear in the accessible description as "0 failed",
  // which is noise in a sentence a screen reader reads out in full.
  const visible = segments.filter((segment) => segment.value > 0);

  const filled = visible.reduce((sum, segment) => sum + segment.value, 0);

  /**
   * The description, built from the segments themselves.
   *
   * This is what carries the bar's meaning for a screen reader, and it is why the
   * segments are not merely colored: "11 answered, 3 ringing, 4 failed of 34
   * contacts" is the whole bar in one sentence.
   */
  const description =
    safeTotal === 0
      ? `${label}: nothing to do yet`
      : `${label}: ${visible.map((segment) => `${segment.value} ${segment.label}`).join(", ")} of ${safeTotal}`;

  return (
    <div
      // `progressbar` with an explicit range, so the overall completion is announced
      // as a proportion. The per-segment breakdown rides on the label, since ARIA has
      // no vocabulary for a stacked bar.
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={safeTotal}
      aria-valuenow={filled}
      aria-label={description}
      className={cn(
        // The track is one step off the card it sits on, so a hairline drawn inside it
        // (an inset ring, which adds no size) keeps the empty part of the bar visible.
        "w-full min-w-0 flex overflow-hidden rounded-pill bg-meter-track inset-ring inset-ring-border-default",
        trackHeight[size],
        className,
      )}
    >
      {visible.map((segment, index) => (
        <div
          // The label is unique per segment in every use here, and is more stable
          // than the index when a segment drops out at zero.
          key={segment.label}
          // A native tooltip, so a sighted pointer user can read a thin segment they
          // cannot otherwise identify. Not the primary channel, which is the legend
          // beside the bar, but it costs nothing.
          title={`${segment.value} ${segment.label}`}
          // Decorative: the parent's `aria-label` already states every segment, and
          // announcing each one again would read the breakdown twice.
          aria-hidden="true"
          className={cn(
            toneFill[segment.tone],
            // A segment that exists never vanishes: three calls ringing out of twelve
            // hundred contacts is a fraction of a pixel, and a bar that hides them reads
            // as nobody being on the line.
            "min-w-1",
            // A hairline between adjacent segments, so two similar tones do not merge
            // into one bar. On the fill rather than as a border, which would change
            // the segment's width and make the proportions wrong.
            index > 0 && "border-s border-s-surface",
            // Work in flight, marked by motion as well as by fill. Respects
            // `prefers-reduced-motion` through the global rule in `theme.css`.
            segment.active === true && "animate-pulse duration-slower",
          )}
          style={{ width: `${(segment.value / safeTotal) * 100}%` }}
        />
      ))}
    </div>
  );
}
