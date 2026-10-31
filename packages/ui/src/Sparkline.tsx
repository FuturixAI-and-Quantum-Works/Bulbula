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

/** The gap between two bars, in the same box units as the bars themselves. */
const BAR_GAP = 4;
/** The shortest a bar is drawn, so a quiet day is still a mark and not a hole. */
const BAR_FLOOR = 2;

export type SparklineProps = {
  /** The series, oldest first. Fewer than two points draws nothing. */
  data: readonly number[];
  /**
   * `line` is a trend. `bars` is one column per day, the latest at full strength and
   * the days before it faded, for a week of counts where each day is its own figure.
   */
  variant?: "line" | "bars";
  /** Layout adjustments from the caller, normally a width and height. */
  className?: string;
};

function SparkBars({
  data,
  className,
}: {
  data: readonly number[];
  className: string | undefined;
}) {
  const high = Math.max(...data, 1);
  const barWidth = (WIDTH - BAR_GAP * (data.length - 1)) / data.length;

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn("block h-8 w-24", className)}
    >
      {data.map((value, index) => {
        const height = Math.max((value / high) * HEIGHT, BAR_FLOOR);
        return (
          <rect
            key={index}
            x={index * (barWidth + BAR_GAP)}
            y={HEIGHT - height}
            width={barWidth}
            height={height}
            rx={1}
            className={cn("fill-series-1", index < data.length - 1 && "opacity-50")}
          />
        );
      })}
    </svg>
  );
}

export function Sparkline({ data, variant = "line", className }: SparklineProps) {
  if (data.length < 2) return null;
  if (variant === "bars") return <SparkBars data={data} className={className} />;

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
