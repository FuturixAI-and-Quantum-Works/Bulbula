import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * A colored dot and the word it stands for: one entry of a legend.
 *
 * For a picture whose colors need naming, such as who is speaking in a recording's
 * strip or which stage of a reply took the time. The dot is decorative and the word is
 * the content, so a hue is never the only channel.
 *
 * The tones are the design system's categorical series plus the two speaker colors, in
 * the order the charts use them, so a legend here matches the bar it explains.
 */

const dot = cva("size-2 shrink-0 rounded-full", {
  variants: {
    tone: {
      series1: "bg-series-1",
      series2: "bg-series-2",
      series3: "bg-series-3",
      series4: "bg-series-4",
      series5: "bg-series-5",
      /** The agent's voice: saffron. */
      voice: "bg-voice",
      /** The person on the line: the neutral grey of the control border. */
      neutral: "bg-border-strong",
    },
  },
  defaultVariants: { tone: "series1" },
});

const label = cva("inline-flex min-w-0 items-center gap-2 whitespace-nowrap", {
  variants: {
    face: {
      /** A legend in the interface's own face. */
      sans: "text-xs font-medium text-muted-foreground",
      /** A reading beside a figure: "heard 210ms". */
      mono: "font-mono text-mono-index text-subtle-foreground",
    },
  },
  defaultVariants: { face: "sans" },
});

export type SeriesTone = NonNullable<VariantProps<typeof dot>["tone"]>;

export type SeriesKeyProps = {
  /** Which color the dot is. */
  tone?: SeriesTone;
  /** Whether the words are a legend label or a reading beside a figure. */
  face?: "sans" | "mono";
  /** The word or reading the dot stands for. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SeriesKey({ tone, face, children, className }: SeriesKeyProps) {
  return (
    <span className={cn(label({ face }), className)}>
      <span aria-hidden="true" className={dot({ tone })} />
      {children}
    </span>
  );
}
