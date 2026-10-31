import { cn } from "../cn";
import { VisuallyHidden } from "../VisuallyHidden";

/**
 * What the agent is doing right now, during a live call.
 *
 * The animation is the fast channel: a caller glances at this a hundred times
 * during a conversation and must read it without stopping to parse text. But
 * animation is the one channel a screen reader cannot see and a reduced-motion
 * user has switched off, so every state also carries a word. `label` always
 * renders, either visibly or into the accessible tree, and no prop removes it.
 *
 * Each state is drawn with a different *construction*, not merely a different
 * hue: idle is a dimmed disc, listening a haloed dot, thinking a swept ring,
 * talking a filled bloom. That is what keeps the four distinguishable once
 * `prefers-reduced-motion` has frozen all of them in place.
 */

/**
 * How much the talking bloom grows and brightens at full amplitude.
 *
 * These map an audio level onto a visual, so they are computed here and handed to
 * CSS as resolved numbers. That keeps the one design decision in one named place
 * rather than spread across interdependent expressions in a style rule.
 */
const BLOOM_SCALE_GAIN = 0.55;
const BLOOM_OPACITY_FLOOR = 0.22;
const BLOOM_OPACITY_GAIN = 0.5;

export type AgentState = "idle" | "listening" | "thinking" | "talking";

/**
 * Per-state appearance. One table rather than separate variant maps, so a state
 * cannot end up with a dot and a label that disagree.
 *
 * The dot carries the state's color: indigo for listening, grey for thinking, saffron
 * for talking. The word stays in the text colors, because the state colors are marks
 * and measure under 4.5:1 as 14px text.
 */
const stateAppearance = {
  idle: {
    // Dimmed, which is what distinguishes idle from the three active states once
    // nothing is moving.
    dot: "bg-subtle-foreground opacity-50",
    label: "text-muted-foreground",
  },
  listening: {
    dot: "bg-listening",
    label: "text-foreground",
  },
  thinking: {
    dot: "bg-thinking",
    label: "text-foreground",
  },
  talking: {
    dot: "bg-talking",
    label: "text-foreground",
  },
} satisfies Record<AgentState, { dot: string; label: string }>;

/**
 * Default copy. Present tense, as a caller reads a live status line: "Listening",
 * not "Listens".
 */
const defaultLabels = {
  idle: "Idle",
  listening: "Listening",
  thinking: "Thinking",
  talking: "Speaking",
} satisfies Record<AgentState, string>;

/**
 * Shared geometry for the layers stacked behind the dot.
 *
 * Scale and opacity only. Both composite on the GPU, so a call screen running
 * this for twenty minutes costs no layout and no repaint.
 */
const LAYER = "pointer-events-none absolute inset-0 rounded-full will-change-[transform,opacity]";

/**
 * The bloom's two computed values, as custom properties.
 *
 * A helper rather than an inline object because `React.CSSProperties` has no index
 * signature for custom properties, so every call site would need its own
 * assertion. One justified assertion here beats several unjustified ones.
 */
function bloomVars(scale: number, opacity: number): React.CSSProperties {
  // SAFETY: both values are numbers computed from a clamped amplitude, and a CSS
  // custom property accepts any value. The assertion only widens the key type,
  // which `CSSProperties` declines to model for custom properties.
  return { "--bloom-scale": scale, "--bloom-opacity": opacity } as React.CSSProperties;
}

export type AgentStateIndicatorProps = Omit<
  React.HTMLAttributes<HTMLElement>,
  "className" | "children" | "style"
> & {
  state: AgentState;
  /**
   * Current output amplitude, 0 to 1. Only the talking state uses it, and only to
   * size the bloom. Omit it and the bloom rests at a fixed size, which is correct
   * for a caller with no analyser attached.
   */
  level?: number;
  /** Overrides the default word. Keep it to one or two words. */
  label?: string;
  /**
   * Moves the label into the accessible tree only, for a dense toolbar where the
   * mark alone is enough for a sighted user. The label is never removed: without
   * it the mark announces as nothing.
   */
  labelHidden?: boolean;
  /** A larger mark, for a call header rather than a table row. */
  large?: boolean;
  className?: string;
};

export function AgentStateIndicator({
  state,
  level,
  label,
  labelHidden = false,
  large = false,
  className,
  ...rest
}: AgentStateIndicatorProps) {
  const text = label ?? defaultLabels[state];
  const appearance = stateAppearance[state];

  // A caller reading amplitude off an analyser can hand over a value outside the
  // range on the first frame or after a clipped sample, and an unclamped one
  // would blow the bloom past the edge of its box.
  const amplitude = level === undefined ? 0 : Math.min(Math.max(level, 0), 1);
  const bloomScale = 1 + amplitude * BLOOM_SCALE_GAIN;
  const bloomOpacity = BLOOM_OPACITY_FLOOR + amplitude * BLOOM_OPACITY_GAIN;

  return (
    <span {...rest} className={cn("inline-flex shrink-0 flex-row items-center gap-2", className)}>
      {/*
        Decorative: every state's meaning is in the label beside it, and a second
        announcement of the same fact is noise on a screen that updates several
        times a minute.
      */}
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex shrink-0 items-center justify-center",
          large ? "size-6" : "size-5",
        )}
      >
        {state === "idle" ? (
          <span className={cn(LAYER, "border border-border-default opacity-60")} />
        ) : null}

        {state === "listening" ? (
          /*
            An expanding ring, the shape of "I am hearing you". Reduced motion
            holds it at a fixed mid-pulse size so it still reads as a ring rather
            than a stray outline.
          */
          <span
            className={cn(
              LAYER,
              "border border-listening animate-ping duration-pulse ease-out",
              "motion-reduce:animate-none motion-reduce:scale-125 motion-reduce:opacity-70",
            )}
          />
        ) : null}

        {state === "thinking" ? (
          /*
            A gradient swept around the ring. The whole layer rotates, which is a
            transform, rather than animating `background-position`, which would
            repaint the gradient every frame.
          */
          <span
            className={cn(
              LAYER,
              "bg-[conic-gradient(from_0deg,transparent_0deg,var(--thinking)_130deg,transparent_240deg)]",
              "opacity-90 animate-spin duration-shimmer",
              "motion-reduce:animate-none",
            )}
          />
        ) : null}

        {state === "talking" ? (
          /*
            A bloom scaled and brightened by the current amplitude. The two values
            arrive as custom properties because they are computed from audio, which
            no static class can express. They carry no design decision of their
            own: the design lives in the gain constants above.
          */
          <span
            className={cn(
              LAYER,
              "bg-talking transition-[transform,opacity] duration-fast ease-out",
              "scale-[var(--bloom-scale)] opacity-[var(--bloom-opacity)]",
              "motion-reduce:transition-none",
            )}
            style={bloomVars(bloomScale, bloomOpacity)}
          />
        ) : null}

        {/* The solid centre. Always painted, so the mark never disappears. */}
        <span className={cn("relative size-3 shrink-0 rounded-full", appearance.dot)} />
      </span>

      {labelHidden ? (
        <VisuallyHidden>{text}</VisuallyHidden>
      ) : (
        <span className={cn("text-sm font-medium", appearance.label)}>{text}</span>
      )}
    </span>
  );
}
