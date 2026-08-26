import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { easing, loop } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { Row } from "../Row";
import { Stack } from "../Stack";
import { Text } from "../Text";
import { VisuallyHidden } from "../VisuallyHidden";
import type { ContainerProps } from "../style-props";

/**
 * One turn in a conversation transcript.
 *
 * Agent and user turns differ on three channels, not one: which side they sit
 * on, which corner of the bubble is squared off, and a named speaker label.
 * Color is the fourth, and the least load-bearing. That redundancy is what keeps
 * a transcript readable in greyscale, for a colorblind reader, and for anyone
 * skimming a two-hundred-turn call at speed.
 *
 * System and tool turns are deliberately not bubbles. They are not speech, and
 * dressing them as speech makes a transcript read as a four-way conversation
 * when it is a two-way one with annotations.
 */

/** The blinking caret shown while text is still arriving. */
const blink = stylex.keyframes({
  "0%": { opacity: 1 },
  "50%": { opacity: 0.15 },
  "100%": { opacity: 1 },
});

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    // A long unbroken agent ID or URL in a turn must not push the whole
    // transcript wider than its column.
    minWidth: 0,
    gap: space.xs,
  },

  /**
   * Alignment is the first and strongest distinguishing channel: the reader's
   * eye tracks two columns without reading a single label.
   */
  alignStart: { alignItems: "flex-start" },
  alignEnd: { alignItems: "flex-end" },
  alignStretch: { alignItems: "stretch" },

  bubble: {
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderRadius: radius.lg,
    borderStyle: "solid",
    borderWidth: border.thin,
    // A bubble that can grow to the full column is unreadable at desktop width.
    // `min` with 100% so a narrow transcript pane still gets a bubble that fits
    // rather than one clipped at a fixed measure.
    maxWidth: `min(100%, ${size.measureBubble})`,
    minWidth: 0,
  },

  /**
   * The squared corner points at its speaker, which is the second channel. The
   * agent's bubble is notched bottom-left, the user's bottom-right.
   */
  bubbleAgent: {
    backgroundColor: color.speakerAgentSubtle,
    borderColor: color.speakerAgent,
    borderBottomLeftRadius: radius.xs,
  },
  bubbleUser: {
    backgroundColor: color.speakerUserSubtle,
    borderColor: color.speakerUser,
    borderBottomRightRadius: radius.xs,
  },

  /**
   * A system note. Centred, no bubble, no side: it belongs to the conversation
   * rather than to a speaker.
   */
  systemNote: {
    alignSelf: "center",
    textAlign: "center",
    maxWidth: `min(100%, ${size.measureNote})`,
  },

  /**
   * A tool call. Monospace on a sunken surface, because this is a machine
   * event and reads as one, and because a tool name is a token to match
   * character by character rather than prose to read.
   */
  toolNote: {
    alignSelf: "flex-start",
    backgroundColor: color.bgSunken,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: color.borderSubtle,
    borderRadius: radius.sm,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    maxWidth: "100%",
  },

  speakerAgent: { color: color.speakerAgent },
  speakerUser: { color: color.speakerUser },
  speakerSystem: { color: color.speakerSystem },

  meta: {
    // Metadata must never be squeezed by a long speaker name, and must not wrap
    // a timestamp mid-number.
    flexShrink: 0,
  },

  /**
   * The interruption marker. A left edge rather than an icon, so it reads at a
   * glance in a scrolling list and does not compete with the text for space.
   */
  interrupted: {
    borderInlineStartWidth: border.marker,
    borderInlineStartColor: color.warning,
  },

  /**
   * The streaming caret. Inline so it sits on the last line of text rather than
   * below it, which is the whole point: it has to look like the next character.
   */
  caret: {
    display: "inline-block",
    width: border.thick,
    height: size.iconSm,
    marginInlineStart: space.xs,
    verticalAlign: "text-bottom",
    borderRadius: radius.full,
    backgroundColor: "currentColor",
    animationName: { default: blink, [media.reducedMotion]: "none" },
    animationDuration: loop.pulse,
    animationTimingFunction: easing.inOut,
    animationIterationCount: "infinite",
    // Frozen, it stays fully opaque: a static caret still reads as "more is
    // coming", and the `aria-busy` below carries the same fact non-visually.
    opacity: { default: null, [media.reducedMotion]: 1 },
  },
});

export type TranscriptRole = "agent" | "user" | "system" | "tool";

/** Default speaker names. Overridable, since a deployment names its own agent. */
const defaultSpeakers = {
  agent: "Agent",
  user: "Caller",
  system: "System",
  tool: "Tool",
} satisfies Record<TranscriptRole, string>;

const speakerToneStyles = {
  agent: styles.speakerAgent,
  user: styles.speakerUser,
  system: styles.speakerSystem,
  tool: styles.speakerSystem,
} satisfies Record<TranscriptRole, stylex.StyleXStyles>;

export type TranscriptTurnProps = Omit<ContainerProps, "children"> & {
  role: TranscriptRole;
  /** What was said, or what the system or tool event was. */
  text: string;
  /**
   * When the turn started. Pre-formatted by the caller, because only the caller
   * knows whether this transcript is timestamped from the call's start or from
   * the wall clock.
   */
  timestamp?: string;
  /** Time from the end of the previous turn to the start of this one. */
  latencyMs?: number;
  /** The speaker was cut off mid-sentence. */
  interrupted?: boolean;
  /** More text is still arriving for this turn. */
  streaming?: boolean;
  /** Overrides the default speaker name. */
  speaker?: string;
};

export function TranscriptTurn({
  role,
  text,
  timestamp,
  latencyMs,
  interrupted = false,
  streaming = false,
  speaker,
  style,
  ...rest
}: TranscriptTurnProps) {
  const speakerName = speaker ?? defaultSpeakers[role];
  const isSpeech = role === "agent" || role === "user";
  const alignment =
    role === "user" ? styles.alignEnd : role === "agent" ? styles.alignStart : styles.alignStretch;

  return (
    <Stack
      {...rest}
      as="article"
      gap="xs"
      // `article` with a label rather than a bare div: it gives a screen reader
      // user a unit to jump between, which is how you skim a long transcript
      // without arrowing through every word.
      aria-label={speakerName}
      // Announces that this turn is still being written, so a screen reader does
      // not read a half-finished sentence as final.
      aria-busy={streaming || undefined}
      style={[styles.root, alignment, style]}
    >
      <Row gap="sm" wrap={false} style={styles.meta}>
        <Text as="span" size="xxs" weight="semibold" tone="inherit" style={speakerToneStyles[role]}>
          {speakerName}
        </Text>
        {timestamp === undefined ? null : (
          <Text as="span" size="xxs" tone="subtle" tabular>
            {timestamp}
          </Text>
        )}
        {latencyMs === undefined ? null : (
          // Rounded to whole milliseconds and given a unit in the accessible
          // name, because "420" alone is meaningless read aloud.
          <Text as="span" size="xxs" tone="subtle" tabular>
            <VisuallyHidden>{`Response latency ${Math.round(latencyMs)} milliseconds`}</VisuallyHidden>
            <span aria-hidden="true">{`${Math.round(latencyMs)}ms`}</span>
          </Text>
        )}
        {interrupted ? (
          <Text as="span" size="xxs" weight="medium" tone="warning">
            Interrupted
          </Text>
        ) : null}
      </Row>

      {isSpeech ? (
        <Text
          as="p"
          size="sm"
          tone="default"
          style={[
            styles.bubble,
            role === "agent" ? styles.bubbleAgent : styles.bubbleUser,
            interrupted && styles.interrupted,
          ]}
        >
          {text}
          {streaming ? <span aria-hidden="true" {...stylex.props(styles.caret)} /> : null}
        </Text>
      ) : (
        <Text
          as="p"
          size="xs"
          tone="muted"
          mono={role === "tool"}
          style={[
            role === "tool" ? styles.toolNote : styles.systemNote,
            interrupted && styles.interrupted,
          ]}
        >
          {text}
          {streaming ? <span aria-hidden="true" {...stylex.props(styles.caret)} /> : null}
        </Text>
      )}
    </Stack>
  );
}
