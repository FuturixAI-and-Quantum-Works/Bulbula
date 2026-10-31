import { cn } from "./cn";

/**
 * A bordered box that scrolls its own content, for a long list that sits beside other
 * things on a page: the catalog of apps next to the form that connects one.
 *
 * Scrolling inside the box rather than the page keeps the form beside it in view while the
 * list is browsed. It is a named region and takes focus, so a keyboard user can reach the
 * hidden part with the arrow keys; without that the only way to scroll it is a pointer.
 */

export type ScrollPanelProps = {
  /** Names the region for assistive technology, such as "App catalog". */
  label: string;
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function ScrollPanel({ label, children, className }: ScrollPanelProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        "min-w-0 max-h-panel-scroll overflow-y-auto p-5",
        "rounded-xl border border-border-default bg-surface",
        "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      {children}
    </div>
  );
}
