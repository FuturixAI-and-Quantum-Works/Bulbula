import { Children } from "react";
import { cn } from "./cn";

/**
 * A row of figures in one card, split by hairlines: the day's numbers read as one
 * reading rather than as four separate boxes asking for equal attention.
 *
 * The hairlines are the gap between cells showing the border colour through, rather than
 * a border on each cell, so they stay single and continuous however the grid wraps: one
 * column on a phone (half a phone is too narrow for a figure and its trend line, which
 * overlap), two by two on a tablet, one row of four on a desktop.
 *
 * Holds `StatTile`s. Each child gets its own cell and padding, so a tile needs no card.
 */

export type StatStripProps = {
  /** What the figures are, for assistive technology, such as "Last 24 hours". */
  label: string;
  /** One `StatTile` per figure. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function StatStrip({ label, children, className }: StatStripProps) {
  const cells = Children.toArray(children);
  return (
    <section
      aria-label={label}
      className={cn(
        "grid min-w-0 grid-cols-1 gap-px overflow-hidden rounded-lg border border-border-default bg-border-subtle sm:grid-cols-2 lg:grid-cols-4",
        className,
      )}
    >
      {cells.map((cell, index) => (
        // Cells have no identity of their own beyond their position in a fixed row.
        <div key={index} className="min-w-0 bg-surface p-4">
          {cell}
        </div>
      ))}
    </section>
  );
}
