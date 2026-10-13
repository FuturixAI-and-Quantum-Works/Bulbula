import { cn } from "./cn";
import { Text } from "./Text";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A vertical bar chart, drawn from divs and tokens.
 *
 * No charting library, deliberately. Every one of them ships its own colors,
 * fonts, and pixel dimensions, which is exactly the token bypass AGENTS.md §3
 * forbids — and the ones that accept a theme accept it as hex strings, which is
 * the same problem one level down. A bar is a box with a height; the interesting
 * part of a chart at this size is the labelling and the accessible fallback, and
 * a library does not help with either.
 *
 * ## What it labels
 *
 * A y axis with gridlines at round values, so a bar can be read as a number and
 * not only as a shape; x labels thinned to a count that fits and never truncated
 * (an ellipsis on a date is worse than no label); a legend whenever there are two
 * series; and a tooltip per bar on hover. The tooltip is CSS only (`group-hover`),
 * so it costs no state and no client boundary.
 *
 * ## How a bar gets its height without an off-scale value
 *
 * The height is data, not design, so it cannot be a token — but it also must not
 * be a literal length in a class string, which the lint rules reject and which
 * would emit a new Tailwind rule per percentage anyway. So each bar carries one
 * CSS custom property, set from the value, and the class reads it. The property
 * is a percentage of the plot area, which resolves against the track's own
 * height and needs no measurement.
 *
 * ## Why the whole chart is also a table
 *
 * A bar chart is a picture, and a picture of thirty numbers is nothing to a
 * screen reader. `aria-hidden` on the bars plus a visually hidden table of the
 * same data means a sighted user gets the shape and everyone else gets the
 * figures — rather than a `role="img"` with a summary that throws away all but
 * the total. Same reason `WaveformScrubber` spells out `aria-valuetext`.
 */

/**
 * One bar's height, as a percentage of the plot area.
 *
 * A helper rather than an inline object because `React.CSSProperties` has no
 * index signature for custom properties, so every call site would need its own
 * assertion. One justified assertion here beats thirty unjustified ones.
 */
function barVars(fraction: number): React.CSSProperties {
  // SAFETY: the value is a percentage built from a clamped fraction, and a CSS
  // custom property accepts any value. The assertion only widens the key type,
  // which `CSSProperties` declines to model for custom properties.
  return { "--voxai-bar-height": `${fraction * 100}%` } as React.CSSProperties;
}

/**
 * The floor on a drawn bar, so a non-zero value is never invisible.
 *
 * A day with one call out of a thousand would otherwise round to nothing and
 * read as a day with no calls, which is a different fact. Zero stays zero: an
 * empty day must look empty.
 */
const MIN_VISIBLE_FRACTION = 0.02;

/** Gridline intervals on the y axis: five lines, four bands. */
const INTERVALS = 4;

/** At most this many x labels, so adjacent labels never collide. */
const MAX_X_LABELS = 8;

/**
 * Rounds the top of the axis up to a value that divides into four clean steps
 * (1, 2, 2.5, 5 or 10 times a power of ten). Without it a chart peaking at 37
 * would label its gridlines 9.25, 18.5 and 27.75.
 */
function niceCeiling(highest: number): number {
  if (highest <= 0) return INTERVALS;
  const rawStep = highest / INTERVALS;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalised = rawStep / magnitude;
  const factor = [1, 2, 2.5, 5, 10].find((candidate) => candidate >= normalised) ?? 10;
  return factor * magnitude * INTERVALS;
}

export type BarChartDatum = {
  /** Stable key, and the x-axis label. */
  readonly label: string;
  readonly value: number;
  /**
   * A second value stacked under the first, for a part-of-whole comparison such
   * as answered calls within total calls. Must not exceed `value`.
   */
  readonly subValue?: number;
  /** Overrides the axis label with something shorter. */
  readonly shortLabel?: string;
};

export type BarChartProps = {
  data: readonly BarChartDatum[];
  /** Names the chart. Becomes the caption of the accessible table. */
  label: string;
  /** Column header for the value in the accessible table, e.g. "Calls". Also the legend entry. */
  valueLabel: string;
  /** Column header for `subValue`, required when any datum carries one. Also the legend entry. */
  subValueLabel?: string;
  /**
   * Formats a value for the y axis, the tooltip and the accessible table. Defaults
   * to the number as written, which is wrong for money and durations.
   */
  formatValue?: (value: number) => string;
  /**
   * Upper bound of the y-axis. Defaults to the largest value rounded up to a
   * round number, which is right for a single chart and wrong for two side by
   * side that must share a scale.
   */
  maxValue?: number;
  /** Show only every nth x-axis label. Defaults to however many keeps them apart. */
  labelEvery?: number;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function BarChart({
  data,
  label,
  valueLabel,
  subValueLabel,
  formatValue = (value) => String(value),
  maxValue,
  labelEvery,
  className,
}: BarChartProps) {
  const highest = data.reduce((peak, datum) => Math.max(peak, datum.value), 0);
  const scale = maxValue !== undefined && maxValue > 0 ? maxValue : niceCeiling(highest);
  const hasSubValues = data.some((datum) => datum.subValue !== undefined);
  const every = labelEvery ?? Math.max(1, Math.ceil(data.length / MAX_X_LABELS));
  // Top of the axis first, so the labels read top to bottom against the gridlines.
  const ticks = Array.from(
    { length: INTERVALS + 1 },
    (_, index) => scale * ((INTERVALS - index) / INTERVALS),
  );

  return (
    <div className={cn("flex flex-col gap-3 min-w-0", className)}>
      {hasSubValues ? (
        // Two series need a key. Without it the darker slab inside each bar is
        // unexplained.
        <div aria-hidden="true" className="flex flex-row flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2">
            <span className="size-2 rounded-xs bg-border-strong" />
            <Text as="span" size="xs" tone="muted">
              {valueLabel}
            </Text>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="size-2 rounded-xs bg-accent" />
            <Text as="span" size="xs" tone="muted">
              {subValueLabel ?? "Subset"}
            </Text>
          </span>
        </div>
      ) : null}

      {/*
        The picture. Hidden from assistive technology because the table below
        carries every number in it; a screen reader reading thirty unlabelled bars
        is worse than silence.
      */}
      <div aria-hidden="true" className="flex flex-row items-start gap-2 min-w-0 pt-2">
        {/*
          The y axis. Each label sits in a zero-height row, so its centre lands on
          its gridline, while the text still gives the column its width: an
          absolutely positioned label would leave the column zero wide and let long
          labels such as "$0.5000" spill out over the card edge.
        */}
        <div className="flex h-40 shrink-0 flex-col justify-between">
          {ticks.map((tick) => (
            <div key={tick} className="flex h-0 items-center justify-end">
              <Text
                as="span"
                size="xxs"
                tone="subtle"
                tabular
                className="shrink-0 whitespace-nowrap"
              >
                {formatValue(tick)}
              </Text>
            </div>
          ))}
        </div>

        <div className="flex min-w-0 grow flex-col gap-2">
          <div className="relative h-40 min-w-0">
            <div className="absolute inset-0 flex flex-col justify-between">
              {ticks.map((tick, index) => (
                <div
                  key={tick}
                  className={cn(
                    "h-0 border-t",
                    // The baseline is a real rule; the rest are quiet guides.
                    index === ticks.length - 1 ? "border-border-strong" : "border-border-subtle",
                  )}
                />
              ))}
            </div>

            <div className="relative flex h-full min-w-0 flex-row items-end gap-1">
              {data.map((datum, index) => {
                const fraction = Math.min(Math.max(datum.value / scale, 0), 1);
                const drawn = datum.value > 0 ? Math.max(fraction, MIN_VISIBLE_FRACTION) : 0;
                const subFraction =
                  datum.subValue === undefined
                    ? null
                    : Math.min(Math.max(datum.subValue / scale, 0), 1);
                // Keep the tooltip inside the chart: the outer bars anchor it to
                // their own edge instead of centring it over a box that would
                // overhang.
                const tooltipPlacement =
                  index < data.length * 0.2
                    ? "start-0"
                    : index >= data.length * 0.8
                      ? "end-0"
                      : "start-1/2 -translate-x-1/2";

                return (
                  <div
                    key={datum.label}
                    // `basis-0 grow` so every bar takes an equal share whatever the
                    // count, and `min-w-0` so thirty bars in a narrow card shrink
                    // rather than forcing the card wider. The whole column is the
                    // hover target, so a short bar is as easy to inspect as a tall one.
                    className="group/bar relative flex h-full min-w-0 grow basis-0 flex-col justify-end rounded-xs hover:bg-surface-hover"
                  >
                    <div
                      className={cn(
                        "relative w-full rounded-t-xs",
                        // With a second series the full bar is the quiet total and
                        // the inner part is ink; alone, the bar is ink.
                        hasSubValues ? "bg-border-strong" : "bg-accent",
                        // The bar grows from the baseline on first paint. Height rather
                        // than transform so the top edge stays crisp, and it is one
                        // property so the transition costs a single layout pass.
                        "transition-[height] duration-normal ease-out motion-reduce:transition-none",
                        "h-(--voxai-bar-height)",
                      )}
                      style={barVars(drawn)}
                    >
                      {subFraction === null ? null : (
                        /*
                          The stacked part, drawn inside the bar from its own
                          baseline. Expressed relative to its parent bar rather than
                          to the axis, since it is positioned inside it.
                        */
                        <div
                          className="absolute inset-x-0 bottom-0 rounded-t-xs bg-accent h-(--voxai-bar-height)"
                          style={barVars(drawn === 0 ? 0 : Math.min(subFraction / drawn, 1))}
                        />
                      )}
                    </div>

                    <div
                      className={cn(
                        "pointer-events-none absolute bottom-full z-10 mb-1 min-w-max",
                        "rounded-sm border border-border-default bg-surface-raised px-2 py-1.5 shadow-md",
                        "invisible opacity-0 transition-opacity duration-instant ease-out",
                        "group-hover/bar:visible group-hover/bar:opacity-100",
                        tooltipPlacement,
                      )}
                    >
                      <Text as="div" size="xs" tone="muted">
                        {datum.label}
                      </Text>
                      <Text as="div" size="sm" weight="semibold" tabular>
                        {formatValue(datum.value)} {valueLabel.toLowerCase()}
                      </Text>
                      {datum.subValue === undefined ? null : (
                        <Text as="div" size="xs" tone="muted" tabular>
                          {formatValue(datum.subValue)} {(subValueLabel ?? "subset").toLowerCase()}
                        </Text>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/*
            The x axis. Same flex geometry as the plot so labels stay under their
            bars. A label is centred on its bar and allowed to overhang it, because
            a bar is narrower than the text; truncating it to bar width is what
            produced "14 Se…".
          */}
          <div className="flex min-w-0 flex-row gap-1">
            {data.map((datum, index) => (
              <div key={datum.label} className="relative h-4 min-w-0 grow basis-0">
                {index % every === 0 ? (
                  <Text
                    as="span"
                    size="xxs"
                    tone="subtle"
                    className="absolute start-1/2 top-0 -translate-x-1/2 whitespace-nowrap"
                  >
                    {datum.shortLabel ?? datum.label}
                  </Text>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/*
        The same data as a real table, for anyone who cannot see the bars. Visually
        hidden rather than absent: this is the chart's accessible representation,
        and a `role="img"` with a one-line summary would throw away every figure.
      */}
      <VisuallyHidden as="div">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">{valueLabel}</th>
              {hasSubValues ? <th scope="col">{subValueLabel ?? "Subset"}</th> : null}
            </tr>
          </thead>
          <tbody>
            {data.map((datum) => (
              <tr key={datum.label}>
                <th scope="row">{datum.label}</th>
                <td>{formatValue(datum.value)}</td>
                {hasSubValues ? (
                  <td>{datum.subValue === undefined ? "—" : formatValue(datum.subValue)}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </VisuallyHidden>
    </div>
  );
}
