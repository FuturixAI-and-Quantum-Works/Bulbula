import { cn } from "./cn";
import { Text } from "./Text";

/**
 * A day as 24 cells, with the hours inside a window filled in. It is the picture of a
 * calling window that two selects cannot give: where in the day it sits, and how much of
 * it there is.
 *
 * Read-only and decorative beyond its label. The two controls that set the window are
 * the real inputs, and this follows them. `from` and `to` are whole hours; a window
 * that ends before it starts wraps past midnight, which is how a night shift is
 * written.
 */

export type HoursStripProps = {
  /** First hour inside the window, 0 to 23. */
  from: number;
  /** The hour the window ends, 1 to 24. The end hour itself is outside the window. */
  to: number;
  /** What the strip says to assistive technology, for example "Calling window, 9:00 to 21:00". */
  label: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function isInside(hour: number, from: number, to: number): boolean {
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

export function HoursStrip({ from, to, label, className }: HoursStripProps) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div role="img" aria-label={label} className="grid grid-cols-24 gap-0.5">
        {HOURS.map((hour) => (
          <span
            key={hour}
            className={cn(
              "h-3.5 rounded-xs border",
              isInside(hour, from, to)
                ? "border-info-border bg-info-subtle"
                : "border-border-subtle bg-background-sunken",
            )}
          />
        ))}
      </div>
      <div aria-hidden="true" className="flex justify-between">
        {["0:00", "6:00", "12:00", "18:00", "24:00"].map((tick) => (
          <Text key={tick} as="span" size="xs" tone="subtle" tabular>
            {tick}
          </Text>
        ))}
      </div>
    </div>
  );
}
