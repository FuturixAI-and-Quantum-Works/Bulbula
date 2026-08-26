import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing, loop } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { Text } from "../Text";
import { VisuallyHidden } from "../VisuallyHidden";
import type { ContainerProps } from "../style-props";

/**
 * What the agent is doing right now, during a live call.
 *
 * The animation is the fast channel: a caller glances at this a hundred times
 * during a conversation and must read it without stopping to parse text. But
 * animation is the only channel a screen reader cannot see and a
 * reduced-motion user has switched off, so every state also carries a word.
 * `label` is always rendered, either visibly or into the accessible tree, and
 * there is no prop that removes it entirely.
 *
 * Each state is drawn with a different *construction*, not merely a different
 * hue: idle is a dimmed disc, listening a haloed dot, thinking a swept ring,
 * talking a filled bloom. That is what keeps the four distinguishable once
 * `prefers-reduced-motion` has frozen all four in place.
 */

/**
 * How much the talking bloom grows and brightens at full amplitude.
 *
 * These map an audio level onto a visual, so they are computed in JavaScript
 * and handed to CSS as a resolved number rather than written into a `calc()`
 * inside a style rule. That keeps the one design decision in one named place
 * instead of spread across three interdependent expressions.
 */
const BLOOM_SCALE_GAIN = 0.55;
const BLOOM_OPACITY_FLOOR = 0.22;
const BLOOM_OPACITY_GAIN = 0.5;

/** A ring expanding outward and fading, the shape of "I am hearing you". */
const halo = stylex.keyframes({
  "0%": { transform: "scale(0.85)", opacity: 0.55 },
  "70%": { transform: "scale(1.7)", opacity: 0 },
  "100%": { transform: "scale(1.7)", opacity: 0 },
});

/** A gradient sweeping around the ring, the shape of "I am working on it". */
const sweep = stylex.keyframes({
  from: { transform: "rotate(0deg)" },
  to: { transform: "rotate(360deg)" },
});

/**
 * The level-reactive scale and opacity of the talking bloom. A dynamic style
 * rather than an inline `style` object, so the value still passes through
 * StyleX and cannot smuggle in anything but these two numbers.
 */
const dynamic = stylex.create({
  bloom: (scale: number, opacity: number) => ({
    "--voxai-agent-bloom-scale": scale,
    "--voxai-agent-bloom-opacity": opacity,
  }),
});

const styles = stylex.create({
  root: {
    display: "inline-flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    // Never stretched or squeezed by the row of call controls it sits in.
    flexShrink: 0,
  },

  /**
   * The indicator's own box. Sized from the icon scale because this reads as a
   * glyph beside a label, and it has to align with the icons in the same
   * toolbar rather than with the controls.
   */
  mark: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: size.iconMd,
    height: size.iconMd,
  },
  markLg: {
    width: size.iconLg,
    height: size.iconLg,
  },

  /** Shared geometry for the two stacked layers behind the dot. */
  layer: {
    position: "absolute",
    inset: 0,
    borderRadius: radius.full,
    // Scale and opacity only. Both composite on the GPU, so a call screen with
    // this running for twenty minutes costs no layout and no repaint.
    willChange: "transform, opacity",
    pointerEvents: "none",
  },

  /** The expanding ring. Only listening animates it. */
  haloIdle: {
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.border,
    opacity: 0.6,
  },
  haloListening: {
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.listening,
    animationName: { default: halo, [media.reducedMotion]: "none" },
    animationDuration: loop.pulse,
    animationTimingFunction: easing.out,
    animationIterationCount: "infinite",
    // Frozen, the ring still has to read as a ring rather than as a stray
    // outline, so it takes a fixed mid-pulse appearance instead of the 0% frame.
    opacity: { default: null, [media.reducedMotion]: 0.7 },
    transform: { default: null, [media.reducedMotion]: "scale(1.35)" },
  },

  /**
   * The swept ring for thinking. A conic gradient rotated as a whole, which is
   * a transform, rather than an animated `background-position`, which would
   * repaint the gradient every frame.
   */
  sweepLayer: {
    backgroundImage: `conic-gradient(from 0deg, transparent 0deg, ${color.thinking} 130deg, transparent 240deg)`,
    animationName: { default: sweep, [media.reducedMotion]: "none" },
    animationDuration: loop.shimmer,
    animationTimingFunction: easing.linear,
    animationIterationCount: "infinite",
    opacity: 0.9,
  },

  /**
   * The talking bloom, scaled and brightened by the current amplitude. It reads
   * the two custom properties set by the dynamic style above; when no level is
   * supplied those default to a resting value so the bloom is still visible.
   */
  bloomLayer: {
    backgroundColor: color.talking,
    transform: "scale(var(--voxai-agent-bloom-scale, 1))",
    opacity: `var(--voxai-agent-bloom-opacity, ${BLOOM_OPACITY_FLOOR})`,
    transitionProperty: "transform, opacity",
    // Short enough to track speech, long enough that a noisy analyser reading
    // does not make the bloom flicker.
    transitionDuration: { default: duration.fast, [media.reducedMotion]: "0s" },
    transitionTimingFunction: easing.out,
  },

  /** The solid centre. Always painted, so the mark never disappears entirely. */
  dot: {
    position: "relative",
    borderRadius: radius.full,
    width: size.iconXs,
    height: size.iconXs,
    flexShrink: 0,
  },
  dotIdle: {
    backgroundColor: color.textSubtle,
    // Hollow rather than filled, which is what distinguishes idle from the
    // three active states once nothing is moving.
    opacity: 0.5,
  },
  dotListening: { backgroundColor: color.listening },
  dotThinking: { backgroundColor: color.thinking },
  dotTalking: { backgroundColor: color.talking },

  labelIdle: { color: color.textMuted },
  labelListening: { color: color.listening },
  labelThinking: { color: color.thinking },
  labelTalking: { color: color.talking },
});

export type AgentState = "idle" | "listening" | "thinking" | "talking";

const dotStyles = {
  idle: styles.dotIdle,
  listening: styles.dotListening,
  thinking: styles.dotThinking,
  talking: styles.dotTalking,
} satisfies Record<AgentState, stylex.StyleXStyles>;

const labelStyles = {
  idle: styles.labelIdle,
  listening: styles.labelListening,
  thinking: styles.labelThinking,
  talking: styles.labelTalking,
} satisfies Record<AgentState, stylex.StyleXStyles>;

/**
 * Default copy. Present tense and first person from the agent's side, because
 * that is how a caller reads a live status line: "Listening", not "Listens".
 */
const defaultLabels = {
  idle: "Idle",
  listening: "Listening",
  thinking: "Thinking",
  talking: "Speaking",
} satisfies Record<AgentState, string>;

export type AgentStateIndicatorProps = Omit<ContainerProps, "children"> & {
  state: AgentState;
  /**
   * Current output amplitude, 0 to 1. Only the talking state uses it, and only
   * to size the bloom. Omit it and the bloom rests at a fixed size, which is
   * correct for a caller that has no analyser attached.
   */
  level?: number;
  /** Overrides the default word for the state. Keep it to one or two words. */
  label?: string;
  /**
   * Moves the label out of the layout and into the accessible tree only, for a
   * dense toolbar where the mark alone is enough for a sighted user. The label
   * is never removed: without it the mark announces as nothing.
   */
  labelHidden?: boolean;
  /** A larger mark, for a call header rather than a table row. */
  large?: boolean;
};

export function AgentStateIndicator({
  state,
  level,
  label,
  labelHidden = false,
  large = false,
  style,
  ...rest
}: AgentStateIndicatorProps) {
  const text = label ?? defaultLabels[state];

  // A caller reading amplitude off an analyser can hand over a value outside
  // the range on the first frame or after a clipped sample, and an unclamped
  // one would blow the bloom past the edge of its box.
  const amplitude = level === undefined ? 0 : Math.min(Math.max(level, 0), 1);
  const bloomScale = 1 + amplitude * BLOOM_SCALE_GAIN;
  const bloomOpacity = BLOOM_OPACITY_FLOOR + amplitude * BLOOM_OPACITY_GAIN;

  return (
    <span {...rest} {...stylex.props(styles.root, style)}>
      {/*
        Decorative: every state's meaning is in the label beside it, and a
        second announcement of the same fact is noise on a screen that already
        updates several times a minute.
      */}
      <span aria-hidden="true" {...stylex.props(styles.mark, large && styles.markLg)}>
        {state === "listening" ? (
          <span {...stylex.props(styles.layer, styles.haloListening)} />
        ) : null}
        {state === "idle" ? <span {...stylex.props(styles.layer, styles.haloIdle)} /> : null}
        {state === "thinking" ? (
          <span {...stylex.props(styles.layer, styles.sweepLayer)} />
        ) : null}
        {state === "talking" ? (
          <span
            {...stylex.props(
              styles.layer,
              styles.bloomLayer,
              dynamic.bloom(bloomScale, bloomOpacity),
            )}
          />
        ) : null}
        <span {...stylex.props(styles.dot, dotStyles[state])} />
      </span>

      {labelHidden ? (
        <VisuallyHidden>{text}</VisuallyHidden>
      ) : (
        <Text as="span" size="sm" weight="medium" tone="inherit" style={labelStyles[state]}>
          {text}
        </Text>
      )}
    </span>
  );
}
