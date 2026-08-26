import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { easing, loop } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { Text } from "../Text";
import { VisuallyHidden } from "../VisuallyHidden";
import type { ContainerProps } from "../style-props";

/**
 * A call's state, as a dot plus a word.
 *
 * The dot is never the only channel. A status list is exactly where color-only
 * encoding fails hardest: completed and failed are a green and a red circle of
 * identical size, which is indistinguishable for a red-green colorblind user
 * and on a projector. So the label is mandatory, either visible or accessible,
 * and each status also has a distinct construction: filled, hollow, ringed, or
 * crossed by a bar.
 *
 * Only an in-progress call pulses. A pulsing dot means "happening right now",
 * and a list where six rows pulse for six different reasons means nothing.
 */

/** A soft breathing pulse, the shape of "on air". */
const breathe = stylex.keyframes({
  "0%": { transform: "scale(1)", opacity: 0.5 },
  "60%": { transform: "scale(2.1)", opacity: 0 },
  "100%": { transform: "scale(2.1)", opacity: 0 },
});

const styles = stylex.create({
  root: {
    display: "inline-flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 0,
  },

  mark: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: size.iconSm,
    height: size.iconSm,
  },

  dot: {
    position: "relative",
    borderRadius: radius.full,
    width: size.iconXs,
    height: size.iconXs,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: "transparent",
  },

  /** The expanding halo behind a live call. */
  pulse: {
    position: "absolute",
    inset: 0,
    borderRadius: radius.full,
    backgroundColor: color.live,
    pointerEvents: "none",
    animationName: { default: breathe, [media.reducedMotion]: "none" },
    animationDuration: loop.pulse,
    animationTimingFunction: easing.out,
    animationIterationCount: "infinite",
    // Frozen it must still read as a halo rather than as a smear, so it takes a
    // fixed mid-pulse size instead of the 0% frame.
    opacity: { default: null, [media.reducedMotion]: 0.35 },
    transform: { default: null, [media.reducedMotion]: "scale(1.6)" },
    // Scale and opacity only, both composited, so a table of live calls costs
    // no layout.
    willChange: "transform, opacity",
  },

  /** Waiting to be dialled. Hollow, because nothing is happening yet. */
  queued: {
    backgroundColor: "transparent",
    borderColor: color.textSubtle,
  },
  /** Dialling. Half-filled, between queued and connected. */
  ringing: {
    backgroundColor: color.warning,
    borderColor: color.warning,
  },
  inProgress: {
    backgroundColor: color.live,
    borderColor: color.live,
  },
  completed: {
    backgroundColor: color.success,
    borderColor: color.success,
  },
  failed: {
    backgroundColor: color.danger,
    borderColor: color.danger,
  },
  /** Rang out. Hollow with a strong edge: reached, but never answered. */
  noAnswer: {
    backgroundColor: "transparent",
    borderColor: color.textMuted,
  },
  busy: {
    backgroundColor: color.warningSubtle,
    borderColor: color.warning,
  },

  /**
   * A bar across the dot, for the two statuses that mean "the call did not
   * happen". This is the shape channel that makes no-answer and busy tellable
   * from queued without reading the label.
   */
  barred: {
    "::after": {
      content: "",
      position: "absolute",
      top: "50%",
      left: 0,
      right: 0,
      height: border.thin,
      backgroundColor: color.textMuted,
      transform: "translateY(-50%)",
    },
  },

  labelQueued: { color: color.textMuted },
  labelRinging: { color: color.warningText },
  labelInProgress: { color: color.dangerText },
  labelCompleted: { color: color.successText },
  labelFailed: { color: color.dangerText },
  labelNoAnswer: { color: color.textMuted },
  labelBusy: { color: color.warningText },
});

export type CallStatus =
  "queued" | "ringing" | "in_progress" | "completed" | "failed" | "no_answer" | "busy";

const dotStyles = {
  queued: styles.queued,
  ringing: styles.ringing,
  in_progress: styles.inProgress,
  completed: styles.completed,
  failed: styles.failed,
  no_answer: styles.noAnswer,
  busy: styles.busy,
} satisfies Record<CallStatus, stylex.StyleXStyles>;

const labelStyles = {
  queued: styles.labelQueued,
  ringing: styles.labelRinging,
  in_progress: styles.labelInProgress,
  completed: styles.labelCompleted,
  failed: styles.labelFailed,
  no_answer: styles.labelNoAnswer,
  busy: styles.labelBusy,
} satisfies Record<CallStatus, stylex.StyleXStyles>;

/**
 * Default copy. Written as the outcome a user would say out loud, which is why
 * `no_answer` is "No answer" rather than "Not answered".
 */
const defaultLabels = {
  queued: "Queued",
  ringing: "Ringing",
  in_progress: "Live",
  completed: "Completed",
  failed: "Failed",
  no_answer: "No answer",
  busy: "Busy",
} satisfies Record<CallStatus, string>;

/** The two statuses drawn with a bar across the dot. */
const barredStatuses = new Set<CallStatus>(["no_answer", "busy"]);

export type CallStatusDotProps = Omit<ContainerProps, "children"> & {
  status: CallStatus;
  /** Overrides the default word. Keep it to one or two words. */
  label?: string;
  /**
   * Moves the label into the accessible tree only, for a dense table cell where
   * the column header already says what the dot means. The label is never
   * removed: a bare dot announces as nothing.
   */
  labelHidden?: boolean;
};

export function CallStatusDot({
  status,
  label,
  labelHidden = false,
  style,
  ...rest
}: CallStatusDotProps) {
  const text = label ?? defaultLabels[status];

  return (
    <span {...rest} {...stylex.props(styles.root, style)}>
      {/*
        Decorative: the label beside it carries the same fact, and announcing
        the status twice per row makes a call list twice as slow to scan with a
        screen reader.
      */}
      <span aria-hidden="true" {...stylex.props(styles.mark)}>
        {status === "in_progress" ? <span {...stylex.props(styles.pulse)} /> : null}
        <span
          {...stylex.props(
            styles.dot,
            dotStyles[status],
            barredStatuses.has(status) && styles.barred,
          )}
        />
      </span>

      {labelHidden ? (
        <VisuallyHidden>{text}</VisuallyHidden>
      ) : (
        <Text as="span" size="sm" weight="medium" tone="inherit" style={labelStyles[status]}>
          {text}
        </Text>
      )}
    </span>
  );
}
