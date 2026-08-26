import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { size } from "@voxai/tokens/space.stylex";
import { easing, loop } from "@voxai/tokens/motion.stylex";
import type { BaseProps } from "./style-props";

/**
 * An indeterminate loading indicator.
 *
 * The rotation is a keyframe animation rather than a transition because it runs
 * once and repeats on its own schedule rather than responding to a state
 * change, which is the one case keyframes are the right tool.
 *
 * `label` is required in the accessible output. A spinner with no accessible
 * name announces as nothing at all, leaving a screen reader user with silence
 * while the app is busy. When the spinner sits inside a control that already
 * announces its busy state, pass `decorative` so it does not double-announce.
 */

const spin = stylex.keyframes({
  from: { transform: "rotate(0deg)" },
  to: { transform: "rotate(360deg)" },
});

const styles = stylex.create({
  root: {
    display: "inline-block",
    flexShrink: 0,
    animationName: spin,
    animationDuration: loop.spin,
    animationTimingFunction: easing.linear,
    animationIterationCount: "infinite",
    // Rotation is GPU-compositable, so this is one of the few places a
    // will-change hint is justified: without it the first frame can stutter.
    willChange: "transform",
  },
  sm: { width: size.iconSm, height: size.iconSm },
  md: { width: size.iconMd, height: size.iconMd },
  lg: { width: size.iconLg, height: size.iconLg },

  /** The unfilled part of the ring. */
  track: { opacity: 0.25 },
  /** The moving arc. Inherits text color so it works on any surface. */
  arc: { opacity: 1 },

  toneCurrent: { color: "currentColor" },
  toneAccent: { color: color.accent },
  toneMuted: { color: color.textMuted },
});

export type SpinnerSize = "sm" | "md" | "lg";
export type SpinnerTone = "current" | "accent" | "muted";

const sizeStyles = {
  sm: styles.sm,
  md: styles.md,
  lg: styles.lg,
} satisfies Record<SpinnerSize, stylex.StyleXStyles>;

const toneStyles = {
  current: styles.toneCurrent,
  accent: styles.toneAccent,
  muted: styles.toneMuted,
} satisfies Record<SpinnerTone, stylex.StyleXStyles>;

export type SpinnerProps = BaseProps & {
  size?: SpinnerSize;
  tone?: SpinnerTone;
  /**
   * What is loading, announced to assistive technology. Defaults to "Loading".
   * Prefer something specific: "Loading call history" tells a screen reader
   * user what to expect.
   */
  label?: string;
  /**
   * Suppress the accessible name, for a spinner inside a control that already
   * communicates its own busy state.
   */
  decorative?: boolean;
};

export function Spinner({
  size: spinnerSize = "md",
  tone = "current",
  label = "Loading",
  decorative = false,
  style,
  ...rest
}: SpinnerProps) {
  return (
    <svg
      {...rest}
      {...stylex.props(styles.root, sizeStyles[spinnerSize], toneStyles[tone], style)}
      viewBox="0 0 24 24"
      fill="none"
      role={decorative ? "presentation" : "status"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
    >
      <circle
        {...stylex.props(styles.track)}
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <path
        {...stylex.props(styles.arc)}
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
