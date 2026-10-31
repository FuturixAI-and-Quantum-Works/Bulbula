import { cva } from "class-variance-authority";
import { cn } from "./cn";
import { SeriesKey, type SeriesTone } from "./SeriesKey";

/**
 * One whole split into labelled parts, as a legend with a thin bar beside it.
 *
 * For the stages of a reply (heard, thought, spoke), where the readings matter more
 * than the picture and the bar is there to show the proportions at a glance. The words
 * carry the figures, so the bar is decorative and hidden from assistive technology.
 *
 * Unlike `ProgressBar`, the parts are categories rather than states, so they take the
 * categorical series colors instead of status tones.
 */

export type PartsBarPart = {
  /** What the part is, as it reads in the legend: "heard". */
  label: string;
  /** The reading beside it: "210ms". */
  detail: string;
  /** Its size, in any unit the other parts share. Only the proportions are drawn. */
  value: number;
  tone: SeriesTone;
};

/*
 * Written out in full, never assembled from the tone name: a class built from a
 * variable does not appear in the source, so Tailwind emits nothing for it. See
 * AGENTS.md section 3.
 */
const fill = cva("h-full", {
  variants: {
    tone: {
      series1: "bg-series-1",
      series2: "bg-series-2",
      series3: "bg-series-3",
      series4: "bg-series-4",
      series5: "bg-series-5",
      voice: "bg-voice",
      neutral: "bg-border-strong",
    },
  },
});

export type PartsBarProps = {
  parts: readonly PartsBarPart[];
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function PartsBar({ parts, className }: PartsBarProps) {
  const total = parts.reduce((sum, part) => sum + Math.max(part.value, 0), 0);

  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      {parts.map((part) => (
        <SeriesKey key={part.label} tone={part.tone} face="mono">
          {`${part.label} ${part.detail}`}
        </SeriesKey>
      ))}
      {total === 0 ? null : (
        <span
          aria-hidden="true"
          className="flex h-1.5 w-18 shrink-0 overflow-hidden rounded-pill"
        >
          {parts.map((part) => (
            <span
              key={part.label}
              className={fill({ tone: part.tone })}
              // A share of the whole, computed from the data: a percentage, not a design value.
              style={{ width: `${(Math.max(part.value, 0) / total) * 100}%` }}
            />
          ))}
        </span>
      )}
    </div>
  );
}
