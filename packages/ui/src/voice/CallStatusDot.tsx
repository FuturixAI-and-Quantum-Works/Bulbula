import { cn } from "../cn";
import { VisuallyHidden } from "../VisuallyHidden";

/**
 * A call's state, as a dot plus a word.
 *
 * The dot is never the only channel. A status list is exactly where color-only
 * encoding fails hardest: completed and failed are a green and a red circle of
 * identical size, indistinguishable for a red-green colorblind user and on a
 * projector. So the label is mandatory, either visible or accessible, and each
 * status also has a distinct construction: filled, hollow, or crossed by a bar.
 *
 * Only an in-progress call pulses. A pulsing dot means "happening right now", and
 * a list where six rows pulse for six different reasons means nothing.
 */

export type CallStatus =
  "queued" | "ringing" | "in_progress" | "completed" | "failed" | "no_answer" | "busy";

/**
 * Per-status appearance: the dot's fill and edge, and the label's color.
 *
 * One table rather than two `cva` variant maps, so a status cannot end up with a
 * dot and a label that disagree.
 */
const statusAppearance = {
  /** Waiting to be dialled. Hollow, because nothing is happening yet. */
  queued: {
    dot: "bg-transparent border-subtle-foreground",
    label: "text-muted-foreground",
  },
  /** Dialling. Filled amber, between queued and connected. */
  ringing: {
    dot: "bg-warning border-warning",
    label: "text-warning-foreground",
  },
  in_progress: {
    dot: "bg-live border-live",
    label: "text-danger-foreground",
  },
  completed: {
    dot: "bg-success border-success",
    label: "text-success-foreground",
  },
  failed: {
    dot: "bg-danger border-danger",
    label: "text-danger-foreground",
  },
  /** Rang out. Hollow with a strong edge: reached, but never answered. */
  no_answer: {
    dot: "bg-transparent border-muted-foreground",
    label: "text-muted-foreground",
  },
  busy: {
    dot: "bg-warning-subtle border-warning",
    label: "text-warning-foreground",
  },
} satisfies Record<CallStatus, { dot: string; label: string }>;

/**
 * Default copy, written as the outcome a user would say out loud, which is why
 * `no_answer` is "No answer" rather than "Not answered".
 */
const defaultLabels = {
  queued: "Queued",
  ringing: "Ringing",
  in_progress: "Live",
  completed: "Completed",
  failed: "Failed",
  no_answer: "No answer",
  busy: "Busy",
} satisfies Record<CallStatus, string>;

/**
 * The two statuses drawn with a bar across the dot.
 *
 * This is the shape channel that makes no-answer and busy tellable from queued
 * without reading the label.
 */
const barredStatuses = new Set<CallStatus>(["no_answer", "busy"]);

export type CallStatusDotProps = Omit<React.HTMLAttributes<HTMLElement>, "className"> & {
  status: CallStatus;
  /** Overrides the default word. Keep it to one or two words. */
  label?: string;
  /**
   * Moves the label into the accessible tree only, for a dense table cell whose
   * column header already says what the dot means. The label is never removed: a
   * bare dot announces as nothing.
   */
  labelHidden?: boolean;
  className?: string;
};

export function CallStatusDot({
  status,
  label,
  labelHidden = false,
  className,
  ...rest
}: CallStatusDotProps) {
  const text = label ?? defaultLabels[status];
  const appearance = statusAppearance[status];

  return (
    <span {...rest} className={cn("inline-flex shrink-0 flex-row items-center gap-2", className)}>
      {/*
        Decorative: the label beside it carries the same fact, and announcing the
        status twice per row makes a call list twice as slow to scan with a screen
        reader.
      */}
      <span
        aria-hidden="true"
        className="relative inline-flex size-4 shrink-0 items-center justify-center"
      >
        {status === "in_progress" ? (
          /*
            The expanding halo behind a live call. Scale and opacity only, both
            composited, so a table of live calls costs no layout.

            Reduced motion holds it at a fixed mid-pulse size rather than the 0%
            frame, so frozen it still reads as a halo instead of a smear.
          */
          <span className="pointer-events-none absolute inset-0 rounded-full bg-live animate-ping duration-pulse ease-out motion-reduce:animate-none motion-reduce:scale-150 motion-reduce:opacity-30" />
        ) : null}
        <span
          className={cn(
            "relative size-3 rounded-full border",
            appearance.dot,
            // The bar, drawn as a pseudo-element so it scales with the dot.
            barredStatuses.has(status) &&
              "after:absolute after:inset-x-0 after:top-1/2 after:h-px after:-translate-y-1/2 after:bg-muted-foreground after:content-['']",
          )}
        />
      </span>

      {labelHidden ? (
        <VisuallyHidden>{text}</VisuallyHidden>
      ) : (
        <span className={cn("text-sm font-medium", appearance.label)}>{text}</span>
      )}
    </span>
  );
}
