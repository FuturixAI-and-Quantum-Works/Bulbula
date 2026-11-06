import { cn } from "./cn";

/**
 * A stretch of content that scrolls on its own, with no box drawn around it, for a list
 * inside a dialog whose header and footer have to stay in view.
 *
 * `ScrollPanel` is the boxed version, for a list that sits beside other things on a page.
 * This one draws nothing, because what it holds already has edges of its own, and a frame
 * around a column of cards is two outlines for one idea. The caller sets the height with
 * a `max-h-*` class.
 *
 * It is a named region and takes focus, so a keyboard user can reach the hidden part with
 * the arrow keys. Its padding is room for the focus rings and selected borders of what it
 * holds, which an `overflow` box would otherwise clip.
 */

export type ScrollRegionProps = {
  /** Names the region for assistive technology, such as "Sarvam voices". */
  label: string;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ScrollRegion({ label, children, className }: ScrollRegionProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        "min-w-0 overflow-y-auto p-1",
        "rounded-md outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      {children}
    </div>
  );
}
