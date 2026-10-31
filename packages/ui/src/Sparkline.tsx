import { cn } from "./cn";

/**
 * A word-sized trend line, with no axes.
 *
 * It shows shape, not value: whether the series is climbing, flat or erratic. The
 * numbers belong to the figure beside it. Decorative to assistive technology for
 * the same reason, so the figure and its change are what get announced.
 *
 * Drawn as one SVG polyline in a fixed 100 by 32 box that stretches to its
 * container. `vector-effect: non-scaling-stroke` keeps the line weight constant
 * while the box stretches, so the stroke is never distorted into a calligraphic
 * smear. The viewBox coordinates are data, not design values.
 */

const WIDTH = 100;
const HEIGHT = 32;
/** Keeps the stroke and the end dot inside the box rather than clipped at the edge. */
const PAD = 2;

export type SparklineProps = {
  /** The series, oldest first. Fewer than two points draws nothing. */
  data: readonly number[];
  /** Layout adjustments from the caller, normally a width and height. */
  className?: string;
};

export function Sparkline({ data, className }: SparklineProps) {
  if (data.length < 2) return null;

  const low = Math.min(...data);
  const high = Math.max(...data);
  // A flat series would divide by zero. Draw it mid-height, which reads as flat.
  const span = high - low;
  const step = (WIDTH - PAD * 2) / (data.length - 1);
  const points = data.map((value, index) => {
    const x = PAD + index * step;
    const y = span === 0 ? HEIGHT / 2 : HEIGHT - PAD - ((value - low) / span) * (HEIGHT - PAD * 2);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn("block h-8 w-24 overflow-visible", className)}
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-series-1 stroke-[1.5] [vector-effect:non-scaling-stroke]"
      />
    </svg>
  );
}
