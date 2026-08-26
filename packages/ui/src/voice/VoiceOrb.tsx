"use client";

import { cn } from "../cn";
import { VisuallyHidden } from "../VisuallyHidden";
import type { AgentState } from "./AgentStateIndicator";

/**
 * The ambient orb for a web-call screen: the thing a user looks at while talking to
 * an agent.
 *
 * ## How it is built, and why not with three.js
 *
 * A 3D renderer for a soft glowing sphere is a large dependency, a WebGL context,
 * and a second animation loop, to draw something CSS already composites for free.
 * This is five stacked layers instead:
 *
 * 1. a wide aura that carries the state color out into the page
 * 2. two offset radial gradients rotating at different speeds and directions, which
 *    is what stops the orb reading as a flat disc, since their overlap drifts and
 *    never repeats on a short cycle
 * 3. a specular highlight offset up and left, giving the sphere a light source
 * 4. an inner shadow at the lower edge, giving it volume
 * 5. a core whose scale follows the audio level
 *
 * ## Why there is no `filter: blur()` anywhere in here
 *
 * The obvious way to build a glow is a blurred layer, and it is the wrong way twice
 * over. A blur is recomputed from scratch whenever the filtered element's pixels
 * change, so anything that repaints a blurred layer costs a full re-blur per frame
 * and drops a call screen to single-digit frame rates on a laptop. And it is
 * redundant here: a `radial-gradient` running to `transparent` is already a soft
 * falloff, so the blur would be expensive work to slightly smooth something that is
 * smooth by construction.
 *
 * Every layer is therefore an unfiltered gradient, and all motion is `transform`
 * and `opacity`, both of which the compositor handles without repainting. The
 * softness comes from where the gradient's stops sit.
 */

/** How much the core grows at full amplitude, as a fraction of its resting size. */
const CORE_SCALE_GAIN = 0.18;
/** How much the aura grows and brightens at full amplitude. */
const AURA_SCALE_GAIN = 0.3;
const AURA_OPACITY_FLOOR = 0.45;
const AURA_OPACITY_GAIN = 0.4;

export type VoiceOrbSize = "sm" | "md" | "lg";

/**
 * Sizes come from the orb scale rather than the page measures this first borrowed.
 * `max-w-full` on every size so the orb shrinks inside a narrow column instead of
 * forcing it to scroll sideways.
 */
const orbSizes = {
  sm: "w-orb-sm max-w-full",
  md: "w-orb-md max-w-full",
  lg: "w-orb-lg max-w-full",
} satisfies Record<VoiceOrbSize, string>;

/**
 * Each state sets one custom property, read by every layer below. One property
 * rather than a rule per layer, so adding a state means adding one entry instead of
 * five.
 */
const stateHues = {
  idle: "[--orb-hue:var(--subtle-foreground)]",
  listening: "[--orb-hue:var(--listening)]",
  thinking: "[--orb-hue:var(--thinking)]",
  talking: "[--orb-hue:var(--talking)]",
} satisfies Record<AgentState, string>;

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

/**
 * The aura's geometry, and the reason the component's box is bigger than the
 * sphere drawn inside it.
 *
 * ## Why the sphere is inset
 *
 * A transform does not change layout, but it *does* count toward the scrollable
 * overflow area. An aura at `inset-0` scaled to 1.3 therefore makes the page
 * scroll sideways even when the orb's own box fits, and the symptom is a
 * horizontal scrollbar on the whole document — which reads as a page bug rather
 * than an orb bug. Measured: a 420px orb pushed a 433px viewport's scroll width to
 * 465px.
 *
 * Clipping the root would stop that by cutting the glow off at a hard circular
 * edge, which is the one thing this whole no-blur construction exists to avoid.
 *
 * So the sphere is inset instead, and `--spacing-orb-*` describes the total
 * footprint including the glow. 12% satisfies
 * `(1 - 2 × inset) × (1 + AURA_SCALE_GAIN) ≤ 1` — 0.76 × 1.3 = 0.988 — so the aura
 * at full amplitude reaches the edge of the box and never passes it. Every layer is
 * positioned in percentages, so this holds at any rendered size, including when
 * `max-w-full` shrinks the orb inside a narrow column.
 *
 * The inset is written out literally rather than interpolated from a constant,
 * because Tailwind's scanner reads raw source text: a class assembled from a
 * variable never appears in the file, so no CSS is emitted and the layer silently
 * collapses to `inset: 0`. Third time that trap has come up; it is in AGENTS.md.
 */
const LAYER = "pointer-events-none absolute inset-[12%] rounded-full";

/**
 * Geometry for a layer inside the sphere, which is already inset by its clipping
 * parent — so these fill it rather than insetting again.
 */
const SPHERE_LAYER = "pointer-events-none absolute inset-0 rounded-full";

export type VoiceOrbProps = {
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
   * Suppresses the accessible name, for an orb on a screen that already shows an
   * `AgentStateIndicator`. Only use it when that other element is present, or the
   * state becomes invisible to a screen reader.
   */
  decorative?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

/**
 * The three level-derived values, as custom properties.
 *
 * A named helper rather than an inline object because `React.CSSProperties` has no
 * index signature for custom properties, so every call site would otherwise need
 * its own assertion.
 */
function orbVars(coreScale: number, auraScale: number, auraOpacity: number): React.CSSProperties {
  // SAFETY: all three are numbers computed from a clamped amplitude, and a CSS
  // custom property accepts any value. The assertion only widens the key type,
  // which `CSSProperties` declines to model for custom properties.
  return {
    "--orb-core-scale": coreScale,
    "--orb-aura-scale": auraScale,
    "--orb-aura-opacity": auraOpacity,
  } as React.CSSProperties;
}

export function VoiceOrb({
  state,
  level,
  size: orbSize = "md",
  label,
  decorative = false,
  className,
}: VoiceOrbProps) {
  // A caller reading an analyser can produce a value outside the range on the first
  // frame or after a clipped sample, and an unclamped one would push the aura past
  // the bounds of its box.
  const amplitude = level === undefined ? 0 : Math.min(Math.max(level, 0), 1);
  const coreScale = 1 + amplitude * CORE_SCALE_GAIN;
  const auraScale = 1 + amplitude * AURA_SCALE_GAIN;
  const auraOpacity = AURA_OPACITY_FLOOR + amplitude * AURA_OPACITY_GAIN;

  return (
    <div
      role={decorative ? "presentation" : "img"}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        // Square, so every round layer inside stays a circle rather than an
        // ellipse. `isolate` establishes the stacking context the layers sit in.
        "relative inline-flex shrink-0 items-center justify-center aspect-square isolate",
        orbSizes[orbSize],
        stateHues[state],
        className,
      )}
      style={orbVars(coreScale, auraScale, auraOpacity)}
    >
      {/*
        Layer 1: the aura. The early `transparent` stop is what makes this read as a
        glow: the color is already at half strength by the midpoint, so the edge
        dissolves rather than ending. That is the softness a blur would otherwise
        have provided, for free.

        Slower than the core, so the aura trails the voice instead of strobing with
        every consonant.
      */}
      <span
        className={cn(
          LAYER,
          "bg-[radial-gradient(circle_at_50%_50%,var(--orb-hue)_0%,transparent_70%)]",
          "scale-[var(--orb-aura-scale)] opacity-[var(--orb-aura-opacity)]",
          "transition-[transform,opacity] duration-normal ease-out motion-reduce:transition-none",
          "will-change-[transform,opacity]",
        )}
      />

      {/*
        The two drifting gradients, in a clipped wrapper of their own.

        They rotate, and rotating a square box inflates its bounding box by up to
        √2 — so positioned by inset alone they overhung the orb's box by several
        pixels at every size, however generous the inset. An inset sized for √2
        would have shrunk the visible sphere to under half its footprint.

        Clipping costs nothing on *these* two specifically, because each is a
        radial gradient that has already run to `transparent` well before the
        sphere's edge (58% and 55%), so there is nothing left to cut off. That is
        not true of the layers below — the volume shadow and the specular highlight
        both carry ink right at the edge, and clipping them puts a hard circular
        line across the sphere. Which is why the clip is scoped to this wrapper
        rather than wrapping the whole sphere, as it did in the first attempt.
      */}
      <span className={cn(LAYER, "overflow-hidden")}>
        <span
          className={cn(
            SPHERE_LAYER,
            "bg-[radial-gradient(circle_at_32%_30%,var(--orb-hue)_0%,transparent_58%)]",
            "opacity-45 animate-orb-drift will-change-transform motion-reduce:animate-none",
          )}
        />
        <span
          className={cn(
            SPHERE_LAYER,
            "bg-[radial-gradient(circle_at_68%_66%,var(--orb-hue)_0%,transparent_55%)]",
            "opacity-35 animate-orb-counter-drift will-change-transform motion-reduce:animate-none",
          )}
        />
      </span>

      {/*
        The resting breath wraps the core rather than sharing its element, so it
        composes with the level scale instead of overwriting it. Two transforms on
        one element would mean the later rule silently wins.

        Inset to the sphere, since it is a direct child of the root, and its own
        child then fills it.
      */}
      <span
        className={cn(
          "pointer-events-none absolute inset-[12%] animate-orb-breathe will-change-transform",
          "motion-reduce:animate-none",
        )}
      >
        {/*
          Layer 5: the core. Scaled by the audio level, which is the one thing in
          the orb that tracks the voice closely enough to read as speech.
        */}
        <span
          className={cn(
            SPHERE_LAYER,
            "bg-[radial-gradient(circle_at_50%_55%,var(--orb-hue)_0%,transparent_72%)]",
            "scale-[var(--orb-core-scale)]",
            "transition-transform duration-fast ease-out motion-reduce:transition-none",
            "will-change-transform",
          )}
        />
      </span>

      {/*
        Layer 3: the specular highlight, offset up and left, which is where a light
        source is assumed to be in every other shadow in this design system.

        `screen` rather than normal blending, so the highlight brightens the color
        beneath it instead of painting a grey film over it. The gradient runs from
        the solid `specular` token to transparent and the layer's own opacity sets
        the strength, rather than baking an alpha into the color.
      */}
      <span
        className={cn(
          LAYER,
          "bg-[radial-gradient(circle_at_36%_28%,var(--specular)_0%,transparent_42%)]",
          "mix-blend-screen opacity-35",
        )}
      />

      {/*
        Layer 4: the lower-edge shading that turns a disc into a sphere. A theme
        token rather than an arbitrary value, because its offset is paired with the
        specular highlight's position above: they are one lighting decision, and
        moving one without the other lights the orb from two directions at once.
      */}
      <span className={cn(LAYER, "shadow-orb-volume opacity-55")} />

      {/*
        Under reduced motion every animation above is off, so the orb would be a
        plain gradient disc. A visible ring restores the sense that this is an
        active element rather than a decorative circle.
      */}
      <span
        className={cn(
          LAYER,
          "border-0 opacity-0",
          "motion-reduce:border-2 motion-reduce:border-[var(--orb-hue)] motion-reduce:opacity-60",
        )}
      />

      {decorative ? null : <VisuallyHidden>{label ?? stateNames[state]}</VisuallyHidden>}
    </div>
  );
}
