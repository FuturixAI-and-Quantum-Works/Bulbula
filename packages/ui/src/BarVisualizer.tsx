import { cn } from "./cn";

/**
 * Five bars that rise and fall while something is speaking, for the "Playing" mark on a
 * voice.
 *
 * Interaction design from ElevenLabs UI's bar visualizer: a short row of rounded bars at
 * uneven heights, each moving on its own beat. Rebuilt on tokens, and simpler: it reads
 * no audio stream, so it says "something is playing" and not how loud. That is all a
 * list row needs, and it spares the page an `AnalyserNode` per row.
 *
 * Idle, the bars rest at their uneven heights in a neutral tone. Under reduced motion they
 * stay at rest even while active, and the word the caller puts beside them carries the
 * state. Decorative either way.
 */

/** Written out in full: the scanner reads source text, so a computed class emits nothing. */
const BARS = [
  { height: "h-2/5", beat: "animate-bar-slow" },
  { height: "h-full", beat: "animate-bar-fast" },
  { height: "h-3/5", beat: "animate-bar-mid" },
  { height: "h-4/5", beat: "animate-bar-slow" },
  { height: "h-1/2", beat: "animate-bar-fast" },
] as const;

export type BarVisualizerProps = {
  /** Whether the bars move. Off, they rest. */
  active: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function BarVisualizer({ active, className }: BarVisualizerProps) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex h-4 shrink-0 items-center gap-0.5", className)}
    >
      {BARS.map((bar, index) => (
        <span
          key={index}
          className={cn(
            "block w-0.5 origin-center rounded-pill will-change-transform",
            bar.height,
            active
              ? cn("bg-voice-foreground motion-reduce:animate-none", bar.beat)
              : "bg-border-strong",
          )}
        />
      ))}
    </span>
  );
}
