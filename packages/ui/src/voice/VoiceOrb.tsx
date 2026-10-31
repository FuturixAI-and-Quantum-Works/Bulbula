"use client";

import { cn } from "../cn";
import { VisuallyHidden } from "../VisuallyHidden";
import type { AgentState } from "./AgentStateIndicator";

/**
 * The saffron orb for a call screen: the thing a user looks at while talking to an
 * agent, and the voice moment's centrepiece.
 *
 * Stacked CSS layers, no WebGL. A 3D renderer for a soft glowing sphere would mean a
 * large dependency, a canvas context and a second animation loop for something the
 * compositor already draws.
 *
 * 1. state rings behind the sphere: indigo ripples while listening, a dotted grey
 *    ring while thinking, saffron rings while talking
 * 2. the body, a radial gradient from gold through saffron to a deeper orange, with
 *    an inner shadow along the lower edge for volume
 * 3. two swirls turning against each other inside the body, a periwinkle one blended
 *    with `screen` and a gold one, whose drifting overlap stops it reading as a disc
 * 4. a specular highlight on the upper face
 *
 * Every layer is an unfiltered gradient and all motion is `transform` and `opacity`.
 * A `filter: blur()` is recomputed whenever the filtered pixels change, which drops a
 * call screen to single-digit frame rates on a laptop, and a gradient that runs to
 * `transparent` is already a soft falloff.
 */

/** How much the body grows at full amplitude, as a fraction of its resting size. */
const BODY_SCALE_GAIN = 0.1;

export type VoiceOrbSize = "sm" | "md" | "lg";

/**
 * Each size is the orb's total footprint, rings included. `max-w-full` on all three
 * so the orb shrinks inside a narrow column instead of widening the page.
 */
const orbSizes = {
  sm: "w-orb-sm max-w-full",
  md: "w-orb-md max-w-full",
  lg: "w-orb-lg max-w-full",
} satisfies Record<VoiceOrbSize, string>;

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

type OrbStateStyle = {
  body: string;
  swirlA: string;
  swirlB: string;
  ringOne: string;
  ringTwo: string;
};

/**
 * What each state changes, in one table so a state cannot be given a ring and no
 * motion, or the reverse.
 *
 * Under `prefers-reduced-motion` nothing loops, and each state keeps a static ring
 * that differs in shape as well as color: listening is one solid ring, thinking a
 * dotted one, talking two solid rings. Idle has none. The state word beside the orb
 * is the other channel. The theme's global rule would only shorten these animations
 * to one 0.01ms run, which ends back at the resting opacity of zero, so each one is
 * turned off outright.
 *
 * Written out in full per state: Tailwind's scanner reads raw source text, so a
 * class assembled from a variable never appears in the file and emits no CSS.
 */
const stateStyles = {
  idle: {
    body: "animate-orb-breathe",
    swirlA: "animate-orb-swirl-a",
    swirlB: "animate-orb-swirl-b",
    ringOne: "",
    ringTwo: "",
  },
  listening: {
    body: "animate-orb-breathe-slow",
    swirlA: "animate-orb-swirl-a",
    swirlB: "animate-orb-swirl-b",
    ringOne:
      "border-listening animate-orb-listen motion-reduce:scale-115 motion-reduce:opacity-80",
    ringTwo: "border-listening animate-orb-listen-late",
  },
  thinking: {
    body: "animate-orb-think",
    swirlA: "animate-orb-swirl-a-fast",
    swirlB: "animate-orb-swirl-b-fast",
    ringOne: "inset-[8%] border-thinking border-dotted opacity-90 animate-orb-ring-spin",
    ringTwo: "",
  },
  talking: {
    body: "animate-orb-talk",
    swirlA: "animate-orb-swirl-a",
    swirlB: "animate-orb-swirl-b",
    ringOne:
      "border-talking animate-orb-talk-ring motion-reduce:scale-115 motion-reduce:opacity-80",
    ringTwo:
      "border-talking animate-orb-talk-ring-late motion-reduce:scale-130 motion-reduce:opacity-50",
  },
} satisfies Record<AgentState, OrbStateStyle>;

/**
 * The sphere's inset, and the reason the component's box is bigger than the sphere
 * drawn inside it.
 *
 * `--spacing-orb-*` is the footprint including the rings. At 16% the sphere is 68% of
 * the box, so a ring expanding to 1.45 times the sphere reaches 98.6% of the box and
 * never passes it. The root also clips, because a rotating layer inflates its
 * bounding box by up to the square root of two, and a transform counts toward the
 * document's scrollable overflow even though it does not affect layout. Without the
 * clip the page grows a horizontal scrollbar. Nothing visible reaches the box edge,
 * so the clip never draws a hard line across ink. See AGENTS.md section 3a.
 *
 * Every layer is positioned in percentages, so this holds at any rendered size,
 * including when `max-w-full` shrinks the orb inside a narrow column.
 */
const RING =
  "pointer-events-none absolute inset-[16%] rounded-full border-2 border-transparent opacity-0 will-change-[transform,opacity] motion-reduce:animate-none";

export type VoiceOrbProps = {
  /** What the agent is doing, which sets the rings and the pace of the body. */
  state: AgentState;
  /**
   * Current amplitude, 0 to 1. Grows the body with the voice. Omit it and the orb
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
 * The level-derived scale, as a custom property.
 *
 * A named helper rather than an inline object because `React.CSSProperties` has no
 * index signature for custom properties, so every call site would otherwise need
 * its own assertion.
 */
function orbVars(bodyScale: number): React.CSSProperties {
  // SAFETY: the value is a number computed from a clamped amplitude, and a CSS custom
  // property accepts any value. The assertion only widens the key type, which
  // `CSSProperties` declines to model for custom properties.
  return { "--orb-level-scale": bodyScale } as React.CSSProperties;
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
  // frame or after a clipped sample, and an unclamped one would push the body into
  // the rings.
  const amplitude = level === undefined ? 0 : Math.min(Math.max(level, 0), 1);
  const bodyScale = 1 + amplitude * BODY_SCALE_GAIN;
  const style = stateStyles[state];

  return (
    <div
      role={decorative ? "presentation" : "img"}
      aria-hidden={decorative ? true : undefined}
      data-state={state}
      className={cn(
        // Square, so every round layer inside stays a circle rather than an ellipse.
        // `isolate` establishes the stacking context the layers sit in.
        "relative inline-flex shrink-0 items-center justify-center aspect-square isolate overflow-hidden",
        orbSizes[orbSize],
        className,
      )}
      style={orbVars(bodyScale)}
    >
      <span aria-hidden="true" className={cn(RING, style.ringOne)} />
      <span aria-hidden="true" className={cn(RING, style.ringTwo)} />

      {/*
        The body. Its own scale follows the audio level through a custom property
        and its animation scales the keyframe `transform`; Tailwind writes `scale` as
        the separate `scale` property, so the two compose instead of one replacing the
        other. Clipped to the circle, because the swirls inside are larger than the
        sphere and rotate.
      */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-[16%] isolate overflow-hidden rounded-full",
          "bg-orb-body shadow-orb-volume",
          "scale-(--orb-level-scale) transition-transform duration-fast ease-out",
          "will-change-transform motion-reduce:transition-none motion-reduce:animate-none",
          style.body,
        )}
      >
        <span
          className={cn(
            "pointer-events-none absolute -inset-1/4 rounded-full",
            "bg-orb-swirl-periwinkle mix-blend-screen opacity-60",
            "will-change-transform motion-reduce:animate-none",
            style.swirlA,
          )}
        />
        <span
          className={cn(
            "pointer-events-none absolute -inset-1/4 rounded-full",
            "bg-orb-swirl-gold opacity-85",
            "will-change-transform motion-reduce:animate-none",
            style.swirlB,
          )}
        />
        <span className="pointer-events-none absolute inset-x-[24%] top-[8%] bottom-[58%] rounded-full bg-orb-shine opacity-45" />
      </span>

      {decorative ? null : <VisuallyHidden>{label ?? stateNames[state]}</VisuallyHidden>}
    </div>
  );
}
