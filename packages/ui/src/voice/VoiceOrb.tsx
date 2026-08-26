"use client";

import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size } from "@voxai/tokens/space.stylex";
import { duration, easing, loop } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { VisuallyHidden } from "../VisuallyHidden";
import type { AgentState } from "./AgentStateIndicator";
import type { BaseProps } from "../style-props";

/**
 * The ambient orb for a web-call screen: the thing a user looks at while
 * talking to an agent.
 *
 * ## How it is built, and why not with three.js
 *
 * A 3D renderer for a soft glowing sphere is a large dependency, a WebGL
 * context, and a second animation loop, to draw something CSS already composites
 * for free. This is five stacked layers instead:
 *
 * 1. a wide, heavily blurred aura that carries the state color into the page
 * 2. two offset radial gradients rotating at different speeds and directions,
 *    which is what stops the orb reading as a flat disc, since their overlap
 *    drifts and never repeats on a short cycle
 * 3. a specular highlight offset up and left, giving the sphere a light source
 * 4. an inner shadow at the lower edge, giving it volume
 * 5. a core whose scale follows the audio level
 *
 * ## Why there is no `filter: blur()` anywhere in here
 *
 * The obvious way to build a glow is a blurred layer, and it is the wrong way
 * twice over. A blur is recomputed from scratch whenever the filtered element's
 * pixels change, so anything that repaints a blurred layer costs a full re-blur
 * per frame and drops a call screen to single-digit frame rates on a laptop.
 * And it is redundant here: a `radial-gradient` running to `transparent` is
 * already a soft falloff, so the blur would be expensive work to slightly
 * smooth something that is smooth by construction.
 *
 * Every layer is therefore an unfiltered gradient, and all motion is `transform`
 * and `opacity`, both of which the compositor handles without repainting. The
 * softness comes from where the gradient's stops sit, which also means the
 * design carries no pixel literals.
 */

/** How much the core grows at full amplitude, as a fraction of its resting size. */
const CORE_SCALE_GAIN = 0.18;
/** How much the aura grows and brightens at full amplitude. */
const AURA_SCALE_GAIN = 0.3;
const AURA_OPACITY_FLOOR = 0.45;
const AURA_OPACITY_GAIN = 0.4;

/** A slow tumble, offset from centre so the layer sweeps rather than spins in place. */
const drift = stylex.keyframes({
  "0%": { transform: "rotate(0deg) scale(1)" },
  "50%": { transform: "rotate(180deg) scale(1.12)" },
  "100%": { transform: "rotate(360deg) scale(1)" },
});

/** The counter-rotation, at a different rate so the two never lock in phase. */
const counterDrift = stylex.keyframes({
  "0%": { transform: "rotate(360deg) scale(1.08)" },
  "50%": { transform: "rotate(180deg) scale(0.95)" },
  "100%": { transform: "rotate(0deg) scale(1.08)" },
});

/** The resting breath, so an idle orb is alive rather than a static circle. */
const breathe = stylex.keyframes({
  "0%": { transform: "scale(1)" },
  "50%": { transform: "scale(1.04)" },
  "100%": { transform: "scale(1)" },
});

/**
 * Level-reactive scale and opacity. A dynamic style rather than an inline
 * `style` object, so the values still pass through StyleX and the only thing a
 * caller can inject is these three numbers.
 */
const dynamic = stylex.create({
  reactive: (coreScale: number, auraScale: number, auraOpacity: number) => ({
    "--voxai-orb-core-scale": coreScale,
    "--voxai-orb-aura-scale": auraScale,
    "--voxai-orb-aura-opacity": auraOpacity,
  }),
});

const styles = stylex.create({
  root: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    // Square, so every round layer inside stays a circle rather than an ellipse.
    aspectRatio: "1",
    // Establishes the stacking and positioning context all five layers sit in.
    isolation: "isolate",

    /**
     * The state color, set once here and read by every layer below. One property
     * rather than a state style per layer, so adding a state means adding one
     * rule instead of five.
     */
    "--voxai-orb-hue": color.listening,
  },

  // Sizes come from the orb scale rather than the page measures this first
  // borrowed. `maxWidth: 100%` on every size so the orb shrinks inside a narrow
  // column instead of forcing it to scroll sideways.
  sizeSm: { width: size.orbSm, maxWidth: "100%" },
  sizeMd: { width: size.orbMd, maxWidth: "100%" },
  sizeLg: { width: size.orbLg, maxWidth: "100%" },

  stateIdle: { "--voxai-orb-hue": color.textSubtle },
  stateListening: { "--voxai-orb-hue": color.listening },
  stateThinking: { "--voxai-orb-hue": color.thinking },
  stateTalking: { "--voxai-orb-hue": color.talking },

  /** Shared geometry. Every layer is a centred circle filling the box. */
  layer: {
    position: "absolute",
    inset: 0,
    borderRadius: radius.full,
    pointerEvents: "none",
  },

  /**
   * Layer 1: the aura, which carries the state color out into the page.
   *
   * The early `transparent` stop is what makes this read as a glow: the color is
   * already at half strength by the midpoint, so the edge dissolves rather than
   * ending. That is the softness a blur would otherwise have provided, for free.
   */
  aura: {
    backgroundImage: "radial-gradient(circle at 50% 50%, var(--voxai-orb-hue) 0%, transparent 70%)",
    transform: "scale(var(--voxai-orb-aura-scale, 1))",
    opacity: `var(--voxai-orb-aura-opacity, ${AURA_OPACITY_FLOOR})`,
    transitionProperty: "transform, opacity",
    // Slower than the core, so the aura trails the voice instead of strobing
    // with every consonant.
    transitionDuration: { default: duration.normal, [media.reducedMotion]: "0s" },
    transitionTimingFunction: easing.out,
    willChange: "transform, opacity",
  },

  /**
   * Layers 2a and 2b: the drifting gradients. Offset from the centre so their
   * rotation sweeps across the orb rather than spinning symmetrically in place,
   * which is what keeps it from reading as a flat disc.
   *
   * Their stops are pulled in tight and their opacity kept below half, so the
   * two blend into one volume of light instead of showing as two overlapping
   * shapes. Same job a blur would do, without the per-frame paint.
   */
  drift: {
    backgroundImage: "radial-gradient(circle at 32% 30%, var(--voxai-orb-hue) 0%, transparent 58%)",
    opacity: 0.45,
    animationName: { default: drift, [media.reducedMotion]: "none" },
    animationDuration: loop.shimmer,
    animationTimingFunction: easing.inOut,
    animationIterationCount: "infinite",
    willChange: "transform",
  },
  counterDrift: {
    backgroundImage: "radial-gradient(circle at 68% 66%, var(--voxai-orb-hue) 0%, transparent 55%)",
    opacity: 0.35,
    animationName: { default: counterDrift, [media.reducedMotion]: "none" },
    // Deliberately not a multiple of the other layer's duration, so the two
    // never return to the same relative position and the orb never visibly loops.
    animationDuration: loop.pulse,
    animationTimingFunction: easing.inOut,
    animationIterationCount: "infinite",
    willChange: "transform",
  },

  /**
   * Layer 5: the core. Scaled by the audio level, which is the one thing in the
   * orb that tracks the voice closely enough to read as speech.
   */
  core: {
    backgroundImage: "radial-gradient(circle at 50% 55%, var(--voxai-orb-hue) 0%, transparent 72%)",
    transform: "scale(var(--voxai-orb-core-scale, 1))",
    transitionProperty: "transform",
    transitionDuration: { default: duration.fast, [media.reducedMotion]: "0s" },
    transitionTimingFunction: easing.out,
    willChange: "transform",
  },

  /**
   * The resting breath, applied to a wrapper around the core so it composes with
   * the level scale instead of overwriting it. Two transforms on one element
   * would mean the later rule silently wins.
   */
  breathing: {
    position: "absolute",
    inset: 0,
    animationName: { default: breathe, [media.reducedMotion]: "none" },
    animationDuration: loop.pulse,
    animationTimingFunction: easing.inOut,
    animationIterationCount: "infinite",
    willChange: "transform",
  },

  /**
   * Layer 3: the specular highlight. Offset up and left, which is where a light
   * source is assumed to be in every other shadow in this design system.
   */
  highlight: {
    /**
     * A light source is white in both themes, so this uses the one semantic
     * token that is pure white in each: `textOnSolid`. That is a stand-in. The
     * token this actually wants is a `specularHighlight`, and until the color
     * scale has one, borrowing a text token is the closest honest option that
     * still keeps the value out of the component.
     *
     * The gradient goes from the solid token to transparent and the layer's own
     * `opacity` sets the strength, rather than baking an alpha into the color,
     * which would need a literal.
     */
    backgroundImage: `radial-gradient(circle at 36% 28%, ${color.textOnSolid} 0%, transparent 42%)`,
    // Screen rather than normal, so the highlight brightens the color beneath it
    // instead of painting a grey film over it.
    mixBlendMode: "screen",
    opacity: 0.35,
  },

  /**
   * Layer 4: the lower-edge shading that turns a disc into a sphere. An inset
   * shadow rather than a gradient, so it hugs the circular edge exactly.
   */
  volume: {
    boxShadow: `inset 0 calc(-1 * ${size.iconLg}) ${size.iconXl} ${color.surfaceOverlay}`,
    opacity: 0.55,
  },

  /**
   * Under reduced motion every animation above is off, so the orb would be a
   * plain gradient disc. A visible ring restores the sense that this is an active
   * element rather than a decorative circle.
   */
  reducedMotionRing: {
    borderStyle: { default: "none", [media.reducedMotion]: "solid" },
    borderWidth: { default: 0, [media.reducedMotion]: border.thick },
    borderColor: { default: "transparent", [media.reducedMotion]: "var(--voxai-orb-hue)" },
    opacity: { default: 0, [media.reducedMotion]: 0.6 },
  },
});

export type VoiceOrbSize = "sm" | "md" | "lg";

const orbSizeStyles = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
} satisfies Record<VoiceOrbSize, stylex.StyleXStyles>;

/**
 * The state rules set only the hue custom property, which `stylex.StyleXStyles`
 * does not describe: that type covers real CSS properties. Deriving the element
 * type from the style object keeps the map exhaustive over the union without
 * widening what each entry is.
 */
type OrbStateStyle = (typeof styles)["stateIdle"];

const stateStyles = {
  idle: styles.stateIdle,
  listening: styles.stateListening,
  thinking: styles.stateThinking,
  talking: styles.stateTalking,
} satisfies Record<AgentState, OrbStateStyle>;

/**
 * What each state is called, for the accessible name. The orb is a picture, so
 * without this a screen reader user on a web-call screen has no idea whether the
 * agent is listening or speaking.
 */
const stateNames = {
  idle: "Agent idle",
  listening: "Agent listening",
  thinking: "Agent thinking",
  talking: "Agent speaking",
} satisfies Record<AgentState, string>;

export type VoiceOrbProps = Omit<BaseProps, "children"> & {
  /** What the agent is doing, which sets the orb's color. */
  state: AgentState;
  /**
   * Current amplitude, 0 to 1. Drives the core and the aura. Omit it and the orb
   * rests, which is correct for a caller with no analyser attached.
   */
  level?: number;
  /** Defaults to `md`, sized for a call screen's hero area. */
  size?: VoiceOrbSize;
  /**
   * Overrides the spoken state name. Pass this when the surrounding UI already
   * names the agent, so the orb can say "Ada is speaking".
   */
  label?: string;
  /**
   * Suppress the accessible name, for an orb on a screen that already shows an
   * `AgentStateIndicator`. Only use it when that other element is present, or the
   * state becomes invisible to a screen reader.
   */
  decorative?: boolean;
};

export function VoiceOrb({
  state,
  level,
  size: orbSize = "md",
  label,
  decorative = false,
  style,
  ...rest
}: VoiceOrbProps) {
  // A caller reading an analyser can produce a value outside the range on the
  // first frame or after a clipped sample, and an unclamped one would push the
  // aura past the bounds of its box.
  const amplitude = level === undefined ? 0 : Math.min(Math.max(level, 0), 1);
  const coreScale = 1 + amplitude * CORE_SCALE_GAIN;
  const auraScale = 1 + amplitude * AURA_SCALE_GAIN;
  const auraOpacity = AURA_OPACITY_FLOOR + amplitude * AURA_OPACITY_GAIN;

  return (
    <div
      {...rest}
      role={decorative ? "presentation" : "img"}
      aria-hidden={decorative ? true : undefined}
      {...stylex.props(
        styles.root,
        orbSizeStyles[orbSize],
        stateStyles[state],
        dynamic.reactive(coreScale, auraScale, auraOpacity),
        style,
      )}
    >
      <span {...stylex.props(styles.layer, styles.aura)} />
      <span {...stylex.props(styles.layer, styles.drift)} />
      <span {...stylex.props(styles.layer, styles.counterDrift)} />
      <span {...stylex.props(styles.breathing)}>
        <span {...stylex.props(styles.layer, styles.core)} />
      </span>
      <span {...stylex.props(styles.layer, styles.highlight)} />
      <span {...stylex.props(styles.layer, styles.volume)} />
      <span {...stylex.props(styles.layer, styles.reducedMotionRing)} />

      {decorative ? null : <VisuallyHidden>{label ?? stateNames[state]}</VisuallyHidden>}
    </div>
  );
}
