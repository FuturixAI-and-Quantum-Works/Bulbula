import { cn } from "./cn";
import { toneFill, type ChartTone } from "./chart-support";
import { Text } from "./Text";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * The axes, gridlines, legend and accessible table around a time-series plot.
 *
 * Shared by `StackedBarChart` and `LineChart` so that two charts stacked in one page
 * have identical geometry: the same y gutter width, the same plot height, and one equal
 * column per day. That is what makes the 14th of the month sit at the same x in every
 * chart, so a dip in one can be traced straight up or down to its neighbour. A chart
 * that sizes its own y gutter to its own labels breaks that, which is how the previous
 * charts ended up misaligned.
 *
 * It draws no data. The plot layer arrives as `children` and fills the plot box, laid
 * out in `columnCount` equal columns with no gap, so a bar and a line point for the
 * same day share a centre.
 *
 * ## Labels are never truncated
 *
 * An x label is centred on its column and allowed to overhang it, because a column is
 * narrower than a date. Clipping it to the column width is what once produced "14 Se…".
 * The caller thins labels to a count that fits, and passes `null` for the ones it skips.
 */

export type ChartTable = {
  /** Names the chart. Becomes the caption of the accessible table. */
  readonly caption: string;
  /** Header of the first column, such as "Day". */
  readonly rowHeader: string;
  readonly columns: readonly string[];
  readonly rows: readonly { readonly label: string; readonly cells: readonly string[] }[];
};

export type ChartLegendEntry = {
  readonly label: string;
  readonly tone: ChartTone;
  /** The series' figure for the whole range, such as its total, shown after the name. */
  readonly summary?: string | undefined;
};

export type ChartFrameProps = {
  /** Formatted y axis labels, top of the axis first, one per gridline. */
  ticks: readonly string[];
  /** One entry per column: the label to draw under it, or null to skip it. */
  xLabels: readonly (string | null)[];
  legend?: readonly ChartLegendEntry[] | undefined;
  table: ChartTable;
  /** The plot layer. It fills the plot box, so it should be absolutely sized. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string | undefined;
};

export function ChartFrame({
  ticks,
  xLabels,
  legend,
  table,
  children,
  className,
}: ChartFrameProps) {
  return (
    <div className={cn("flex flex-col gap-3 min-w-0", className)}>
      {legend === undefined || legend.length === 0 ? null : (
        <ul
          aria-hidden="true"
          className="m-0 flex list-none flex-row flex-wrap items-center gap-x-4 gap-y-1 p-0"
        >
          {legend.map((entry) => (
            <li key={entry.label} className="inline-flex items-center gap-2">
              <span className={cn("size-2 rounded-xs", toneFill[entry.tone])} />
              <Text as="span" size="xs" tone="muted">
                {entry.label}
              </Text>
              {entry.summary === undefined ? null : (
                <Text as="span" size="xs" weight="medium" tabular>
                  {entry.summary}
                </Text>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex min-w-0 flex-row items-start gap-2 pt-2">
        {/*
          The y axis. A fixed-width gutter, wide enough for the longest label any chart
          here draws, so every chart's plot starts at the same x. Each label sits in a
          zero-height row so its centre lands on its gridline.
        */}
        <div aria-hidden="true" className="flex h-40 w-14 shrink-0 flex-col justify-between">
          {ticks.map((tick, index) => (
            <div key={`${tick}-${index}`} className="flex h-0 items-center justify-end">
              <Text as="span" size="xs" tone="subtle" tabular className="whitespace-nowrap">
                {tick}
              </Text>
            </div>
          ))}
        </div>

        <div className="flex min-w-0 grow flex-col gap-2">
          <div className="relative h-40 min-w-0">
            <div aria-hidden="true" className="absolute inset-0 flex flex-col justify-between">
              {ticks.map((tick, index) => (
                <div
                  key={`${tick}-${index}`}
                  className={cn(
                    "h-0 border-t",
                    // The baseline is a real rule; the rest are quiet guides.
                    index === ticks.length - 1 ? "border-border-default" : "border-border-subtle",
                  )}
                />
              ))}
            </div>
            <div className="absolute inset-0">{children}</div>
          </div>

          <div aria-hidden="true" className="flex min-w-0 flex-row">
            {xLabels.map((label, index) => (
              <div key={index} className="relative h-4 min-w-0 grow basis-0">
                {label === null ? null : (
                  <Text
                    as="span"
                    size="xs"
                    tone="subtle"
                    className="absolute start-1/2 top-0 -translate-x-1/2 whitespace-nowrap"
                  >
                    {label}
                  </Text>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* The same figures as a real table, for anyone who cannot see the plot. */}
      <VisuallyHidden as="div">
        <table>
          <caption>{table.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{table.rowHeader}</th>
              {table.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {row.cells.map((cell, index) => (
                  <td key={index}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </VisuallyHidden>
    </div>
  );
}
