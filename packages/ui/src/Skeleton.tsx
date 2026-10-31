import { cn } from "./cn";

/**
 * A placeholder in the shape of the content that is loading.
 *
 * Worth the effort over a centered spinner only when the skeleton actually
 * matches the layout that replaces it. A skeleton whose shape is wrong causes
 * the page to jump when real content lands, which is more disruptive than a
 * spinner would have been.
 *
 * The whole group is announced once by the container rather than per shape,
 * because a screen reader reading "loading" twelve times for a twelve-row table
 * is worse than silence.
 */

/**
 * The shared placeholder surface and its pulse.
 *
 * A pulsing placeholder is decoration rather than information, so it stops
 * entirely when motion is unwelcome and holds a dimmed state instead. The
 * global reduced-motion rule in `theme.css` collapses the animation but leaves
 * the shape at full opacity, which reads as solid content rather than a
 * placeholder, so the dimmed resting state is set here as well.
 */
const placeholder = [
  // The neutral wash rather than the sunken step: sunken is one step off the canvas
  // and a placeholder in it would be nearly invisible on the page.
  "bg-neutral-subtle rounded-sm",
  // Never lets a skeleton collapse to nothing inside a flex parent.
  "shrink-0",
  "animate-pulse animation-duration-[var(--transition-duration-pulse)]",
  "motion-reduce:animate-none motion-reduce:opacity-70",
];

/** A line of text. Height follows the line box rather than the glyph. */
const textLine = "h-3 rounded-xs";

export type SkeletonProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "style" | "children"
> & {
  /**
   * `text` for a line of copy, `block` for a card or image, `circle` for an
   * avatar. Defaults to `block`.
   */
  variant?: "text" | "block" | "circle";
  /** CSS width. Defaults to filling the parent. */
  width?: string;
  /** CSS height. Required for `block` and `circle`; `text` derives its own. */
  height?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Skeleton({ variant = "block", width, height, className, ...rest }: SkeletonProps) {
  return (
    <div
      {...rest}
      className={cn(
        placeholder,
        variant === "text" && textLine,
        variant === "circle" && "rounded-full",
        className,
      )}
      // Sizes come from the caller as CSS values rather than tokens, because a
      // skeleton traces the shape of specific content: a name column is 40% of
      // a row, not a spacing step. Inline width and height are the only way to
      // say that, and they carry no color or spacing decision with them.
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

export type SkeletonTextProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "children"
> & {
  /** Number of lines. The last one is shortened so the block reads as prose. */
  lines?: number;
  /** Announced to assistive technology in place of the individual shapes. */
  label?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

/**
 * Several text lines as one announced group, for a loading paragraph or a
 * loading list row.
 */
export function SkeletonText({
  lines = 3,
  label = "Loading",
  className,
  ...rest
}: SkeletonTextProps) {
  return (
    <div
      {...rest}
      className={cn("flex flex-col gap-2", className)}
      role="status"
      aria-label={label}
    >
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={index}
          className={cn(
            placeholder,
            textLine,
            // The last line of a paragraph, short so the block reads as prose.
            index === lines - 1 && lines > 1 && "w-3/5",
          )}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
