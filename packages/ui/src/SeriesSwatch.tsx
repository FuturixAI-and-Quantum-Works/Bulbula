import { cn } from "./cn";
import { toneFill, type ChartTone } from "./chart-support";

/**
 * The small square of a chart series' colour, set beside a name in a table so a row can be
 * matched to its line.
 *
 * Decorative: the name always sits next to it and the chart's own legend and table say the
 * same thing in words, so the colour is never the only way to tell the series apart.
 */

export type SeriesSwatchProps = {
  tone: ChartTone;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SeriesSwatch({ tone, className }: SeriesSwatchProps) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2.5 shrink-0 rounded-xs", toneFill[tone], className)}
    />
  );
}
