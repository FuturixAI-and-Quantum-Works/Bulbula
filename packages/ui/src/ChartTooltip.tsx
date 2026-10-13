import { cn } from "./cn";
import { toneFill, type ChartTone } from "./chart-support";
import { Text } from "./Text";

/**
 * The card a chart column shows on hover or keyboard focus.
 *
 * CSS only: it is hidden until its column, which must carry the `group/col` class, is
 * hovered or contains focus, so it costs no state and no client boundary. Hidden with
 * `invisible` rather than `display: none` so it keeps its measured size and never
 * flickers on the first hover.
 *
 * Decorative to assistive technology. Each chart renders its figures as a real table
 * for a screen reader, and reading the tooltip aloud as well would say everything twice.
 */

export type ChartTooltipRow = {
  readonly label: string;
  readonly value: string;
  /** Draws a swatch matching the series, so the row can be tied to the legend. */
  readonly tone?: ChartTone;
};

export type ChartTooltipProps = {
  /** What the column is, such as the day. */
  title: string;
  rows: readonly ChartTooltipRow[];
  /** Which edge of the column the card hangs from. */
  placement: "start" | "center" | "end";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

const placementClass = {
  start: "start-0",
  center: "start-1/2 -translate-x-1/2",
  end: "end-0",
} satisfies Record<ChartTooltipProps["placement"], string>;

export function ChartTooltip({ title, rows, placement, className }: ChartTooltipProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute bottom-full z-10 mb-1 min-w-max",
        "rounded-sm border border-border-default bg-surface-raised px-2.5 py-2 shadow-md",
        "invisible opacity-0 transition-opacity duration-instant ease-out",
        "group-hover/col:visible group-hover/col:opacity-100",
        "group-focus-within/col:visible group-focus-within/col:opacity-100",
        placementClass[placement],
        className,
      )}
    >
      <Text as="div" size="xs" tone="muted">
        {title}
      </Text>
      <div className="mt-1 flex flex-col gap-0.5">
        {rows.map((row) => (
          <div key={row.label} className="flex flex-row items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2">
              {row.tone === undefined ? null : (
                <span className={cn("size-2 shrink-0 rounded-xs", toneFill[row.tone])} />
              )}
              <Text as="span" size="xs" tone="muted">
                {row.label}
              </Text>
            </span>
            <Text as="span" size="sm" weight="semibold" tabular>
              {row.value}
            </Text>
          </div>
        ))}
      </div>
    </div>
  );
}
