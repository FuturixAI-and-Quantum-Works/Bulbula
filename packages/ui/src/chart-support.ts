/**
 * What the time-series charts share: the meaning-named tones, the y scale, the way a
 * data-driven length reaches a class, and where a tooltip sits.
 *
 * Not a component, so it is not exported from the barrel; `StackedBarChart`,
 * `LineChart`, `ChartFrame` and `BreakdownList` import it.
 */

/**
 * The tones a series can carry, named for what they mean rather than for a color so a
 * theme change moves every chart at once. A tone is never the only channel: every chart
 * labels its series in a legend, its tooltip and its accessible table.
 *
 * `accent` is the plain first series and draws in `series-1`, the indigo of the design
 * system's categorical palette; `series2` to `series5` are the next four steps of that
 * palette, for a chart whose series are categories rather than states. The status tones
 * keep their own colors, for a series that is a state.
 */
export type ChartTone =
  | "accent"
  | "series2"
  | "series3"
  | "series4"
  | "series5"
  | "success"
  | "warning"
  | "danger"
  | "neutral"
  | "subtle";

/*
 * Written out in full, never assembled from the tone name. `` `bg-${tone}-solid` ``
 * does not appear literally in the source, so Tailwind's scanner would emit no CSS and
 * every series would render transparent. See AGENTS.md section 3.
 */
export const toneFill = {
  accent: "bg-series-1",
  series2: "bg-series-2",
  series3: "bg-series-3",
  series4: "bg-series-4",
  series5: "bg-series-5",
  success: "bg-success-solid",
  warning: "bg-warning-solid",
  danger: "bg-danger-solid",
  neutral: "bg-neutral-solid",
  subtle: "bg-border-strong",
} satisfies Record<ChartTone, string>;

export const toneStroke = {
  accent: "stroke-series-1",
  series2: "stroke-series-2",
  series3: "stroke-series-3",
  series4: "stroke-series-4",
  series5: "stroke-series-5",
  success: "stroke-success-solid",
  warning: "stroke-warning-solid",
  danger: "stroke-danger-solid",
  neutral: "stroke-neutral-solid",
  subtle: "stroke-border-strong",
} satisfies Record<ChartTone, string>;

/** Gridline intervals on the y axis: five lines, four bands. */
export const INTERVALS = 4;

/**
 * Rounds the top of the axis up so it divides into four clean steps (1, 2, 2.5, 5 or 10
 * times a power of ten). Without it a chart peaking at 37 would label its gridlines
 * 9.25, 18.5 and 27.75.
 */
export function niceCeiling(highest: number): number {
  if (highest <= 0) return INTERVALS;
  const rawStep = highest / INTERVALS;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalised = rawStep / magnitude;
  const factor = [1, 2, 2.5, 5, 10].find((candidate) => candidate >= normalised) ?? 10;
  return factor * magnitude * INTERVALS;
}

/** Axis values from the top down, one per gridline. */
export function axisTicks(scale: number): number[] {
  return Array.from(
    { length: INTERVALS + 1 },
    (_, index) => scale * ((INTERVALS - index) / INTERVALS),
  );
}

/** At most this many x labels, so adjacent labels never collide. */
const MAX_X_LABELS = 10;

/** Every nth label to draw so that no more than `MAX_X_LABELS` appear. */
export function labelStride(count: number): number {
  return Math.max(1, Math.ceil(count / MAX_X_LABELS));
}

/**
 * A length that comes from data, handed to a class through a custom property.
 *
 * A bar's height cannot be a token and must not be a literal in a class string, which
 * the lint rules reject. So the element carries one custom property set from the value
 * and the class reads it. `CSSProperties` has no index signature for custom properties,
 * so the widening assertion lives here once instead of at every call site.
 */
export function percentVar(name: string, fraction: number): React.CSSProperties {
  const clamped = Math.min(Math.max(fraction, 0), 1);
  // SAFETY: the value is a percentage built from a clamped fraction and a custom
  // property accepts any value; the assertion only widens the key type.
  return { [name]: `${clamped * 100}%` } as React.CSSProperties;
}

/**
 * Where a column's tooltip sits so it stays inside the chart: the outer columns anchor
 * it to their own edge instead of centring it over a box that would overhang.
 */
export function tooltipPlacement(index: number, count: number): "start" | "center" | "end" {
  if (index < count * 0.2) return "start";
  if (index >= count * 0.8) return "end";
  return "center";
}
