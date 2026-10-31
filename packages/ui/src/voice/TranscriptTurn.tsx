import { PlayIcon } from "@hugeicons/core-free-icons";
import { cn } from "../cn";
import { Icon } from "../Icon";
import { IconButton } from "../IconButton";
import { Tooltip } from "../Tooltip";
import { VisuallyHidden } from "../VisuallyHidden";

/**
 * One turn in a conversation transcript.
 *
 * Agent and caller turns differ on three channels, not one: which side they sit on,
 * the fill and edge of the bubble (saffron for the agent, grey for the caller), and a
 * named speaker label. The label stays even where the side makes the speaker obvious.
 * That redundancy is what keeps a transcript readable in greyscale, for a colorblind
 * reader, and for anyone skimming a two-hundred-turn call at speed.
 *
 * System and tool turns are deliberately not bubbles. They are not speech, and
 * dressing them as speech makes a transcript read as a four-way conversation when
 * it is a two-way one with annotations.
 */

export type TranscriptRole = "agent" | "user" | "system" | "tool";

/** Default speaker names. Overridable, since a deployment names its own agent. */
const defaultSpeakers = {
  agent: "Agent",
  user: "Caller",
  system: "System",
  tool: "Tool",
} satisfies Record<TranscriptRole, string>;

/**
 * Per-role appearance. One table rather than several variant maps, so a role
 * cannot end up with a bubble on one side and a label colored for the other.
 */
const roleAppearance = {
  agent: {
    // Alignment is the first and strongest channel: the reader's eye tracks two
    // columns without reading a single label.
    align: "items-start",
    speaker: "text-speaker-agent",
    turn: "rounded-lg border border-voice-border bg-speaker-agent-subtle px-4 py-3 max-w-[min(100%,var(--container-bubble))]",
    text: "text-body text-foreground",
  },
  user: {
    align: "items-end",
    speaker: "text-speaker-user",
    turn: "rounded-lg border border-border-default bg-speaker-user-subtle px-4 py-3 max-w-[min(100%,var(--container-bubble))]",
    text: "text-body text-foreground",
  },
  system: {
    // Centred, no bubble, no side: it belongs to the conversation rather than to
    // a speaker.
    align: "items-center",
    speaker: "text-speaker-system",
    turn: "items-center text-center max-w-[min(100%,var(--container-note))]",
    text: "text-caption text-speaker-system",
  },
  tool: {
    align: "items-start",
    speaker: "text-speaker-system",
    // Monospace on a sunken surface, because this is a machine event and reads as
    // one, and because a tool name is a token to match character by character
    // rather than prose to read.
    turn: "rounded-sm border border-border-subtle bg-background-sunken px-2 py-1 max-w-full",
    text: "font-mono text-caption text-muted-foreground",
  },
} satisfies Record<TranscriptRole, { align: string; speaker: string; turn: string; text: string }>;

/**
 * The streaming caret. Inline so it sits on the last line of text rather than
 * below it, which is the point: it has to look like the next character.
 *
 * Frozen under reduced motion it stays fully opaque. A static caret still reads as
 * "more is coming", and `aria-busy` on the turn carries the same fact non-visually.
 */
/**
 * Devanagari anywhere in the turn. A Hindi turn needs the taller `body-hi` line, or
 * the headline stroke and matras clip, and `lang` so a screen reader switches voice.
 */
const DEVANAGARI = /[ऀ-ॿ]/;

const CARET =
  "ml-1 inline-block h-4 w-0.5 rounded-full bg-current align-text-bottom animate-pulse duration-pulse ease-in-out motion-reduce:animate-none motion-reduce:opacity-100";

export type TranscriptTurnProps = Omit<
  React.HTMLAttributes<HTMLElement>,
  "className" | "children"
> & {
  role: TranscriptRole;
  /** What was said, or what the system or tool event was. */
  text: string;
  /**
   * The same words in another language, in a smaller muted line under the turn, for a
   * sample call whose speech the reader may not follow. Real transcripts do not carry it.
   */
  translation?: string | undefined;
  /**
   * When the turn started. Pre-formatted by the caller, because only the caller
   * knows whether this transcript is timestamped from the call's start or from the
   * wall clock.
   */
  timestamp?: string;
  /** Time from the end of the previous turn to the start of this one. */
  latencyMs?: number | undefined;
  /**
   * What the latency was made of, as a sentence for a tooltip on the latency chip.
   * Pre-formatted by the caller, since only the caller knows the stages. Ignored when
   * `latencyMs` is absent.
   */
  latencyDetail?: string | undefined;
  /** The speaker was cut off mid-sentence. */
  interrupted?: boolean;
  /** More text is still arriving for this turn. */
  streaming?: boolean;
  /** Overrides the default speaker name. */
  speaker?: string;
  /**
   * This is the turn being heard right now, for a transcript that follows a
   * recording. Drawn as a ring on the bubble, so it survives greyscale.
   */
  active?: boolean;
  /**
   * Adds a play control to the turn's header that starts the recording from here.
   * Omit it when there is no audio to play. Revealed on hover and focus, and always
   * shown where there is no hover, so a touch user can still reach it.
   */
  onPlayFromHere?: () => void;
  className?: string;
};

export function TranscriptTurn({
  role,
  text,
  translation,
  timestamp,
  latencyMs,
  latencyDetail,
  interrupted = false,
  streaming = false,
  speaker,
  active = false,
  onPlayFromHere,
  className,
  ...rest
}: TranscriptTurnProps) {
  const speakerName = speaker ?? defaultSpeakers[role];
  const appearance = roleAppearance[role];
  const isSpeech = role === "agent" || role === "user";
  const isHindi = isSpeech && DEVANAGARI.test(text);

  return (
    <article
      {...rest}
      // `article` with a label rather than a bare div: it gives a screen reader
      // user a unit to jump between, which is how you skim a long transcript
      // without arrowing through every word.
      aria-label={speakerName}
      // Announces that this turn is still being written, so a screen reader does
      // not read a half-finished sentence as final.
      aria-busy={streaming || undefined}
      // Full width, with the turn aligned inside it, so the side holds wherever the
      // caller places the article.
      className={cn("group/turn flex min-w-0 flex-col", appearance.align, className)}
    >
      <div
        className={cn(
          "flex min-w-0 flex-col gap-1",
          appearance.turn,
          // The interruption marker. A left edge rather than an icon, so it reads
          // at a glance in a scrolling list without competing for space. `border-s-3`
          // is the marker width: `cn` reads `border-s-marker` as a second edge color
          // and drops it in favor of `border-s-warning`.
          interrupted && "border-s-3 border-s-warning",
          // The turn being heard. A ring rather than a fill change, because the
          // bubble's fill already encodes the speaker. Not on a system line, which has
          // no bubble: the ring would be drawn hard against the text itself.
          active && role !== "system" && "ring-2 ring-ring",
        )}
      >
        {/* Metadata must never be squeezed by a long speaker name, and must not
            wrap a timestamp mid-number. */}
        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          <span className={cn("text-caption font-medium", appearance.speaker)}>{speakerName}</span>
          {interrupted ? (
            <span className="text-caption font-medium text-warning-foreground">Interrupted</span>
          ) : null}
          {latencyMs === undefined ? null : latencyDetail === undefined ? (
            // Given a unit in the accessible name, because "420" alone is
            // meaningless read aloud.
            <span className="font-mono text-caption text-subtle-foreground">
              <VisuallyHidden>{`Response latency ${Math.round(latencyMs)} milliseconds`}</VisuallyHidden>
              <span aria-hidden="true">{`${Math.round(latencyMs)}ms`}</span>
            </span>
          ) : (
            // With a breakdown the chip is focusable, so a keyboard user can open the
            // tooltip too, and its hit area is padded to the touch minimum without
            // changing the metadata row's height.
            <Tooltip content={latencyDetail}>
              <span
                tabIndex={0}
                className={cn(
                  "relative rounded-xs font-mono text-caption text-subtle-foreground cursor-default",
                  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  "after:content-[''] after:absolute after:top-1/2 after:left-1/2",
                  "after:-translate-x-1/2 after:-translate-y-1/2 after:min-w-touch after:min-h-touch",
                )}
              >
                <VisuallyHidden>{`Response latency ${Math.round(latencyMs)} milliseconds`}</VisuallyHidden>
                <span aria-hidden="true">{`${Math.round(latencyMs)}ms`}</span>
              </span>
            </Tooltip>
          )}
          {timestamp === undefined && onPlayFromHere === undefined ? null : (
            <div className="ms-auto flex items-center gap-1">
              {timestamp === undefined ? null : (
                <span className="font-mono text-caption text-subtle-foreground">{timestamp}</span>
              )}
              {onPlayFromHere === undefined ? null : (
                <IconButton
                  icon={<Icon icon={PlayIcon} size="xs" />}
                  label={timestamp === undefined ? "Play from here" : `Play from ${timestamp}`}
                  size="sm"
                  // The button's visual box is the control height; negative margins keep it
                  // from making the header row taller than its text. The hit area is
                  // already 44px through the button's own pseudo-element.
                  className="-my-2 transition-opacity duration-instant opacity-0 group-hover/turn:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  onClick={onPlayFromHere}
                />
              )}
            </div>
          )}
        </div>

        <p
          lang={isHindi ? "hi" : undefined}
          className={cn("m-0 [overflow-wrap:anywhere]", appearance.text, isHindi && "text-body-hi")}
        >
          {text}
          {streaming ? <span aria-hidden="true" className={CARET} /> : null}
        </p>

        {translation === undefined ? null : (
          <p className="m-0 text-caption text-muted-foreground [overflow-wrap:anywhere]">
            {translation}
          </p>
        )}
      </div>
    </article>
  );
}
