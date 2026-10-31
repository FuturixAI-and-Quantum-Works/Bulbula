import { cn } from "./cn";
import { ChartFrame } from "./ChartFrame";
import { ChartTooltip } from "./ChartTooltip";
import {
  axisTicks,
  labelStride,
  niceCeiling,
  percentVar,
  toneFill,
  toneStroke,
  tooltipPlacement,
  type ChartTone,
} from "./chart-support";

/**
 * One or more lines across periods, on the same columns as `StackedBarChart`.
 *
 * For a rate or a latency, where the question is the trend rather than the volume. A
 * point sits at the centre of its day's column, which is where the bar for that day is
 * centred in a `StackedBarChart`, so a line and a bar chart stacked on a page line up
 * day for day.
 *
 * ## A day with no data is a gap, not a zero
 *
 * Response time has no value on a day with no calls. Drawing it as zero would plunge the
 * line to the baseline and read as the agent answering instantly, which is the opposite
 * of the truth. So a `null` breaks the line, and a point with no neighbours is drawn as
 * a dot so a single quiet-day sample is not invisible.
 *
 * Starts the y axis at zero. A line that autoscales to its own range makes a 5%
 * wobble look like a collapse.
 */

export type LineSeries = {
  readonly label: string;
  readonly tone: ChartTone;
  /** The series' figure for the range, shown beside its name in the legend. */
  readonly summary?: string | undefined;
  /** Draws the line in dashes, so two lines differ by more than their colour. */
  readonly dashed?: boolean;
};

export type LineDatum = {
  readonly key: string;
  readonly label: string;
  readonly shortLabel?: string;
  /** One value per series, in the order of `series`. Null for no data. */
  readonly values: readonly (number | null)[];
};

export type LineChartProps = {
  data: readonly LineDatum[];
  series: readonly LineSeries[];
  /** Names the chart. Becomes the caption of the accessible table. */
  label: string;
  rowHeader?: string;
  /** Formats a value for the tooltip and the table. */
  formatValue: (value: number) => string;
  /** Formats a y axis label. Defaults to `formatValue`. */
  formatTick?: (value: number) => string;
  /** Fixes the top of the y axis, such as 1 for a rate. */
  maxValue?: number;
  /** What the tooltip and table say for a day with no value. */
  emptyText?: string;
  className?: string;
};

/** The viewBox height. Only a coordinate system: the box stretches to the plot. */
const VIEW_HEIGHT = 100;

export function LineChart({
  data,
  series,
  label,
  rowHeader = "Day",
  formatValue,
  formatTick,
  maxValue,
  emptyText = "No data",
  className,
}: LineChartProps) {
  const highest = data.reduce(
    (peak, datum) => Math.max(peak, ...datum.values.map((value) => value ?? 0)),
    0,
  );
  const scale = maxValue !== undefined && maxValue > 0 ? maxValue : niceCeiling(highest);
  const stride = labelStride(data.length);
  const tick = formatTick ?? formatValue;
  const count = data.length;

  const yFor = (value: number) =>
    VIEW_HEIGHT - Math.min(Math.max(value / scale, 0), 1) * VIEW_HEIGHT;

  /** Runs of consecutive days that have a value, as polyline point lists. */
  const runsFor = (seriesIndex: number) => {
    const runs: { points: string[]; start: number }[] = [];
    data.forEach((datum, index) => {
      const value = datum.values[seriesIndex] ?? null;
      if (value === null) return;
      const previous = data[index - 1]?.values[seriesIndex] ?? null;
      const point = `${index + 0.5},${yFor(value).toFixed(2)}`;
      const current = runs.at(-1);
      if (previous === null || current === undefined) runs.push({ points: [point], start: index });
      else current.points.push(point);
    });
    return runs;
  };

  const lonelyDays = series.map((_, seriesIndex) => {
    const days = new Set<number>();
    for (const run of runsFor(seriesIndex)) {
      if (run.points.length === 1) days.add(run.start);
    }
    return days;
  });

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
        columns: series.map((entry) => entry.label),
        rows: data.map((datum) => ({
          label: datum.label,
          cells: series.map((_, seriesIndex) => {
            const value = datum.values[seriesIndex] ?? null;
            return value === null ? emptyText : formatValue(value);
          }),
        })),
      }}
    >
      <svg
        viewBox={`0 0 ${count} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        className="absolute inset-0 size-full overflow-visible"
      >
        {series.map((entry, seriesIndex) =>
          runsFor(seriesIndex)
            .filter((run) => run.points.length > 1)
            .map((run) => (
              <polyline
                key={`${entry.label}-${run.start}`}
                points={run.points.join(" ")}
                fill="none"
                // Dashes are in screen units because the stroke is non-scaling.
                strokeDasharray={entry.dashed === true ? "6 4" : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={cn(
                  toneStroke[entry.tone],
                  "stroke-[2] [vector-effect:non-scaling-stroke]",
                )}
              />
            )),
        )}
      </svg>

      <div className="absolute inset-0 flex flex-row">
        {data.map((datum, index) => {
          const rows = series.map((entry, seriesIndex) => {
            const value = datum.values[seriesIndex] ?? null;
            return {
              label: entry.label,
              value: value === null ? emptyText : formatValue(value),
              tone: entry.tone,
            };
          });

          return (
            <div
              key={datum.key}
              className="group/col relative h-full min-w-0 grow basis-0 rounded-xs hover:bg-surface-hover"
            >
              {series.map((entry, seriesIndex) => {
                const value = datum.values[seriesIndex] ?? null;
                if (value === null) return null;
                return (
                  <span
                    key={entry.label}
                    aria-hidden="true"
                    className={cn(
                      "absolute start-1/2 bottom-(--voxai-point-y) size-2 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-surface",
                      toneFill[entry.tone],
                      // A lone sample has no line to carry it, so it keeps its dot.
                      lonelyDays[seriesIndex]?.has(index) === true
                        ? ""
                        : "invisible group-hover/col:visible",
                    )}
                    style={percentVar("--voxai-point-y", value / scale)}
                  />
                );
              })}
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
