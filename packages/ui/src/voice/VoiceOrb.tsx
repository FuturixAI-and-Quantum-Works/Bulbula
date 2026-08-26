"use client";

import { cn } from "../cn";
import { VisuallyHidden } from "../VisuallyHidden";
import type { AgentState } from "./AgentStateIndicator";

/**
 * The ambient orb for a web-call screen: the thing a user looks at while talking to
 * an agent.
 *
 * Five stacked CSS layers, no WebGL. A 3D renderer for a soft glowing sphere would
 * mean a large dependency, a canvas context, and a second animation loop for
 * something the compositor already draws.
 *
 * 1. a wide aura that carries the state color out into the page
 * 2. two offset radial gradients rotating at different speeds and directions, whose
 *    drifting overlap is what stops the orb reading as a flat disc
 * 3. a specular highlight offset up and left, giving the sphere a light source
 * 4. an inner shadow at the lower edge, giving it volume
 * 5. a core whose scale follows the audio level
 *
 * A blurred layer is the obvious way to build a glow, and it is both slow and
 * unnecessary here. A blur is recomputed from scratch whenever the filtered
 * element's pixels change, so a repaint costs a full re-blur every frame and drops
 * a call screen into single-digit frame rates on a laptop. It is also redundant: a
 * `radial-gradient` running to `transparent` is already a soft falloff, so the blur
 * would be expensive work to slightly smooth something already smooth.
 *
 * So every layer is an unfiltered gradient, all motion is `transform` and
 * `opacity`, and the softness comes from where the gradient stops sit. There is no
 * `filter: blur()` anywhere in this file, and adding one would undo the whole
 * construction.
 */

/** How much the core grows at full amplitude, as a fraction of its resting size. */
const CORE_SCALE_GAIN = 0.18;
/** How much the aura grows and brightens at full amplitude. */
const AURA_SCALE_GAIN = 0.3;
const AURA_OPACITY_FLOOR = 0.45;
const AURA_OPACITY_GAIN = 0.4;

export type VoiceOrbSize = "sm" | "md" | "lg";

/**
 * Each size is the orb's total footprint, glow included. `max-w-full` on all three
 * so the orb shrinks inside a narrow column instead of widening the page.
 */
const orbSizes = {
  sm: "w-orb-sm max-w-full",
  md: "w-orb-md max-w-full",
  lg: "w-orb-lg max-w-full",
} satisfies Record<VoiceOrbSize, string>;

/**
 * Each state sets one custom property, which every layer below reads. That keeps a
 * new state to one entry here instead of a rule in each of five layers.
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
 * A transform does not change layout, but it *does* count toward the scrollable
 * overflow area. An aura at `inset-0` scaled to 1.3 therefore makes the page scroll
 * sideways even when the orb's own box fits. The symptom is a horizontal scrollbar
 * on the whole document, which reads as a page bug, not an orb bug. Measured: a
 * 420px orb pushed a 433px viewport's scroll width to 465px.
 *
 * Clipping the root would stop that by cutting the glow off at a hard circular
 * edge, the one thing this whole no-blur construction exists to avoid.
 *
 * So the sphere is inset, and `--spacing-orb-*` describes the total footprint
 * including the glow. 12% satisfies
 * `(1 - 2 × inset) × (1 + AURA_SCALE_GAIN) ≤ 1`, that is 0.76 × 1.3 = 0.988, so the
 * aura at full amplitude reaches the edge of the box and never passes it. Every
 * layer is positioned in percentages, so this holds at any rendered size, including
 * when `max-w-full` shrinks the orb inside a narrow column.
 *
 * Write the inset out literally. Tailwind's scanner reads raw source text, so a
 * class built by interpolating a constant never appears in the file, emits no CSS,
 * and collapses the layer silently to `inset: 0`. See AGENTS.md §3.
 */
const LAYER = "pointer-events-none absolute inset-[12%] rounded-full";

/**
 * Geometry for a layer inside the sphere. Its clipping parent is already inset, so
 * these fill it.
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
        glow. The color is already at half strength by the midpoint, so the edge
        dissolves instead of ending, which is the softness a blur would have
        provided.

        Slower than the core, so the aura trails the voice instead of strobing on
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

        They rotate, and rotating a square inflates its bounding box by up to √2, so
        an inset alone cannot contain them: they overhung the orb's box at every
        size, and an inset sized for √2 would have shrunk the visible sphere to
        under half its footprint.

        The clip is scoped to just these two because each is a radial gradient that
        has already run to `transparent` well before the sphere's edge (58% and
        55%), leaving nothing to cut off. The volume shadow and specular highlight
        below both carry ink right at the edge, and clipping those puts a hard
        circular line across the sphere.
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
        The resting breath gets its own wrapper so it composes with the core's level
        scale. Putting both transforms on one element means the later rule silently
        wins and the level stops showing.

        A direct child of the root, so it carries the sphere inset and the core
        inside it fills that.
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
        Layer 3: the specular highlight, offset up and left, where every other shadow
        in this design system assumes the light source is.

        `screen` blending, so the highlight brightens the color beneath it instead of
        painting a grey film over it. The gradient runs from the solid `specular`
        token to transparent and the layer's opacity sets the strength, which keeps
        the alpha out of the token.
      */}
      <span
        className={cn(
          LAYER,
          "bg-[radial-gradient(circle_at_36%_28%,var(--specular)_0%,transparent_42%)]",
          "mix-blend-screen opacity-35",
        )}
      />

      {/*
        Layer 4: the lower-edge shading that turns a disc into a sphere. Its offset
        is a theme token because it is paired with the specular highlight's position
        above: the two are one lighting decision, and moving either alone lights the
        orb from two directions at once.
      */}
      <span className={cn(LAYER, "shadow-orb-volume opacity-55")} />

      {/*
        Under reduced motion every animation above is off, leaving a plain gradient
        disc. The ring restores the sense that this is an active element and not
        decoration.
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
