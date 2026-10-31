import { cn } from "./cn";
import { ChartFrame } from "./ChartFrame";
import { ChartTooltip } from "./ChartTooltip";
import {
  axisTicks,
  labelStride,
  niceCeiling,
  percentVar,
  toneFill,
  tooltipPlacement,
  type ChartTone,
} from "./chart-support";

/**
 * One bar per period, each split into the parts of a whole.
 *
 * Built for "calls per day, by how they ended": the bar's height is the total and its
 * segments are the outcomes, so one chart shows both volume and mix without making the
 * reader compare heights across a gap. With a single series it is a plain bar chart.
 *
 * ## Every bar can lead somewhere
 *
 * A datum with an `href` is a link over its whole column, so a short bar is as easy to
 * hit as a tall one, and it is focusable, so the chart is operable from the keyboard.
 * The element is the caller's (`as`), on the same terms as `ButtonLink`: the design
 * system will not import `next/link`, and a plain anchor would reload the whole shell.
 *
 * ## Why this is not `BarChart` with more props
 *
 * `BarChart` holds one value and one stacked sub-value, and sizes its own y gutter to
 * its labels. This one takes any number of series and lays out on `ChartFrame`'s fixed
 * geometry, which is what lets several charts on a page share day columns.
 */

export type StackedBarSeries = {
  readonly label: string;
  readonly tone: ChartTone;
  /** The series' total for the range, shown beside its name in the legend. */
  readonly summary?: string | undefined;
};

export type StackedBarDatum = {
  /** Stable key for the column. */
  readonly key: string;
  /** The full label, for the tooltip and the accessible table. */
  readonly label: string;
  /** What to draw under the bar, when shorter than `label`. */
  readonly shortLabel?: string;
  /** One value per series, in the order of `series`. */
  readonly values: readonly number[];
  /** Where clicking the bar goes. Omit for a bar that is not a link. */
  readonly href?: string;
  /** Names the destination for a screen reader, such as "View these calls". */
  readonly hrefLabel?: string;
};

export type StackedBarChartProps = {
  data: readonly StackedBarDatum[];
  series: readonly StackedBarSeries[];
  /** Names the chart. Becomes the caption of the accessible table. */
  label: string;
  /** Header of the table's first column. Defaults to "Day". */
  rowHeader?: string;
  /** Formats a value for the tooltip and the table. */
  formatValue?: (value: number) => string;
  /** Formats a y axis label. Defaults to `formatValue`; pass a shorter form for durations. */
  formatTick?: (value: number) => string;
  /** The router's link component, for client-side navigation. Defaults to `a`. */
  as?: React.ElementType;
  /** Fixes the top of the y axis, for charts that must share a scale. */
  maxValue?: number;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

/**
 * The floor on a drawn bar, so a non-zero value is never invisible. A day with one call
 * out of a thousand would otherwise round to nothing and read as a day with no calls.
 * Zero stays zero.
 */
const MIN_VISIBLE_FRACTION = 0.02;

export function StackedBarChart({
  data,
  series,
  label,
  rowHeader = "Day",
  formatValue = String,
  formatTick,
  as: Link = "a",
  maxValue,
  className,
}: StackedBarChartProps) {
  const totals = data.map((datum) => datum.values.reduce((sum, value) => sum + value, 0));
  const highest = totals.reduce((peak, total) => Math.max(peak, total), 0);
  const scale = maxValue !== undefined && maxValue > 0 ? maxValue : niceCeiling(highest);
  const stride = labelStride(data.length);
  const tick = formatTick ?? formatValue;
  const showTotal = series.length > 1;

  return (
    <ChartFrame
      className={className}
      ticks={axisTicks(scale).map(tick)}
      xLabels={data.map((datum, index) =>
        index % stride === 0 ? (datum.shortLabel ?? datum.label) : null,
      )}
      legend={series.length > 1 ? series : undefined}
      table={{
        caption: label,
        rowHeader,
        columns: showTotal
          ? [...series.map((entry) => entry.label), "Total"]
          : [series[0]?.label ?? "Value"],
        rows: data.map((datum, index) => ({
          label: datum.label,
          cells: [
            ...datum.values.map(formatValue),
            ...(showTotal ? [formatValue(totals[index] ?? 0)] : []),
          ],
        })),
      }}
    >
      <div className="flex h-full min-w-0 flex-row">
        {data.map((datum, index) => {
          const total = totals[index] ?? 0;
          const drawn = total > 0 ? Math.max(total / scale, MIN_VISIBLE_FRACTION) : 0;
          const rows = [
            ...series.flatMap((entry, seriesIndex) => {
              const value = datum.values[seriesIndex] ?? 0;
              return value > 0 || !showTotal
                ? [{ label: entry.label, value: formatValue(value), tone: entry.tone }]
                : [];
            }),
            ...(showTotal ? [{ label: "Total", value: formatValue(total) }] : []),
          ];

          return (
            <div
              key={datum.key}
              className="group/col relative flex h-full min-w-0 grow basis-0 flex-col justify-end rounded-xs px-px hover:bg-surface-hover"
            >
              <div
                className="flex w-full flex-col-reverse overflow-hidden rounded-t-xs transition-[height] duration-normal ease-out motion-reduce:transition-none h-(--voxai-bar-height)"
                style={percentVar("--voxai-bar-height", drawn)}
              >
                {series.map((entry, seriesIndex) => {
                  const value = datum.values[seriesIndex] ?? 0;
                  if (value <= 0) return null;
                  return (
                    <div
                      key={entry.label}
                      className={cn(
                        "w-full shrink-0 h-(--voxai-segment-height)",
                        toneFill[entry.tone],
                      )}
                      style={percentVar("--voxai-segment-height", value / total)}
                    />
                  );
                })}
              </div>

              {datum.href === undefined ? null : (
                <Link
                  href={datum.href}
                  aria-label={`${datum.label}: ${formatValue(total)}. ${datum.hrefLabel ?? "View details"}`}
                  className="absolute inset-0 rounded-xs outline-none focus-visible:outline-2 focus-visible:outline-ring"
                />
              )}

              <ChartTooltip
                title={datum.label}
                rows={rows}
                placement={tooltipPlacement(index, data.length)}
              />
            </div>
          );
        })}
      </div>
    </ChartFrame>
  );
}
