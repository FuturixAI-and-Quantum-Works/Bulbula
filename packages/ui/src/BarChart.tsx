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
  /** Column header for the value in the accessible table, e.g. "Calls". */
  valueLabel: string;
  /** Column header for `subValue`, required when any datum carries one. */
  subValueLabel?: string;
  /**
   * Formats a value for display in the tooltip and the accessible table. Defaults
   * to the number as written, which is wrong for money and durations.
   */
  formatValue?: (value: number) => string;
  /**
   * Upper bound of the y-axis. Defaults to the largest value present, which is
   * right for a single chart and wrong for two side by side that must share a
   * scale.
   */
  maxValue?: number;
  /** Show only every nth x-axis label, for a series too dense to label fully. */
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
  labelEvery = 1,
  className,
}: BarChartProps) {
  const highest = maxValue ?? data.reduce((peak, datum) => Math.max(peak, datum.value), 0);
  // An all-zero series would divide by zero and put every bar at NaN.
  const scale = highest > 0 ? highest : 1;
  const hasSubValues = data.some((datum) => datum.subValue !== undefined);

  return (
    <div className={cn("flex flex-col gap-2 min-w-0", className)}>
      {/*
        The plot. Hidden from assistive technology because the table below carries
        every number in it; a screen reader reading thirty unlabelled bars is
        worse than silence.
      */}
      <div aria-hidden="true" className="flex flex-row items-end gap-1 h-40 min-w-0">
        {data.map((datum) => {
          const fraction = Math.min(Math.max(datum.value / scale, 0), 1);
          const drawn =
            datum.value > 0 ? Math.max(fraction, MIN_VISIBLE_FRACTION) : 0;
          const subFraction =
            datum.subValue === undefined
              ? null
              : Math.min(Math.max(datum.subValue / scale, 0), 1);

          return (
            <div
              key={datum.label}
              // `basis-0 grow` so every bar takes an equal share whatever the
              // count, and `min-w-0` so thirty bars in a narrow card shrink
              // rather than forcing the card wider.
              className="relative flex h-full min-w-0 grow basis-0 flex-col justify-end"
            >
              {/*
                The track. A faint column behind each bar, so a zero-value day is
                visibly a day with no calls rather than a gap in the chart.
              */}
              <div className="absolute inset-0 rounded-xs bg-background-sunken" />
              <div
                className={cn(
                  "relative w-full rounded-xs bg-accent",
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
                    The stacked part, drawn inside the bar from its own baseline.
                    A darker step of the same hue rather than a second color: this
                    is a portion of the bar above it, not a separate series, and a
                    contrasting hue would read as one.
                  */
                  <div
                    className="absolute inset-x-0 bottom-0 rounded-xs bg-accent-active h-(--voxai-bar-height)"
                    style={barVars(
                      // Expressed relative to its parent bar rather than to the
                      // axis, since it is positioned inside it.
                      drawn === 0 ? 0 : Math.min(subFraction / drawn, 1),
                    )}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* The x axis. Same flex geometry as the plot so labels stay under their bars. */}
      <div aria-hidden="true" className="flex flex-row gap-1 min-w-0">
        {data.map((datum, index) => (
          <div key={datum.label} className="min-w-0 grow basis-0 text-center">
            {index % labelEvery === 0 ? (
              <Text as="span" size="xxs" tone="subtle" className="block truncate">
                {datum.shortLabel ?? datum.label}
              </Text>
            ) : null}
          </div>
        ))}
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
