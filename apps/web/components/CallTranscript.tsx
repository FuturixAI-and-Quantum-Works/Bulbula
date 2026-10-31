import {
  Badge,
  Card,
  EmptyState,
  Icon,
  PartsBar,
  Row,
  Stack,
  Text,
  TranscriptList,
  TranscriptView,
  VisuallyHidden,
  type IconSvgElement,
  type TranscriptTurnProps,
} from "@voxai/ui";
import { CallEnd01Icon, Call02Icon, Message01Icon } from "@hugeicons/core-free-icons";
import type { TurnRole } from "@voxai/core";
import type { CallTurn } from "../lib/queries/calls";
import { PlaybackTurn } from "./PlaybackTurn";
import {
  LOW_CONFIDENCE,
  SLOW_RESPONSE_MS,
  slowestStage,
  stageDetail,
  stageLabel,
} from "../lib/call-display";
import { formatLatency, formatOffset } from "../lib/format";

/**
 * One call's transcript, turn by turn.
 *
 * A server component. The turns never change once a call has ended, so there is
 * nothing here for the client to own, and rendering it on the server keeps the
 * formatting and the whole transcript out of the browser bundle. `TranscriptView`
 * is a client component and takes these as children, which is exactly the boundary
 * React Server Components are for.
 *
 * ## What is annotated and why
 *
 * A transcript on its own answers "what was said". The annotations answer the
 * questions someone actually opens this page with:
 *
 * - **Which stage was slow.** The four latency stages are stored separately because
 *   each has a different fix, so a slow turn names the dominant stage rather than
 *   only its total. That is the difference between "this turn took 2.8s" and "the
 *   model took 2.6s of it, use a smaller one".
 * - **Where the agent was cut off.** `interrupted` on a run of agent turns means the
 *   agent talks too long, which no other field reveals.
 * - **Where the transcriber was unsure.** A low confidence score is the explanation
 *   for an agent reply that reads as a non-sequitur: it answered what it heard, and
 *   what it heard was wrong.
 * - **What a tool did, and how long it took.** A tool call is the most common cause
 *   of a long silence mid-call, and a caller hearing three seconds of nothing says
 *   "hello?" and derails the turn.
 */

/**
 * `TurnRole` is core's four-value enum and `TranscriptRole` is the primitive's.
 * They happen to have the same members, and this map is what keeps that a fact
 * rather than an assumption — `satisfies` makes a divergence a compile error here
 * instead of an unstyled turn.
 */
const roleForPrimitive = {
  agent: "agent",
  user: "user",
  system: "system",
  tool: "tool",
} as const satisfies Record<TurnRole, "agent" | "user" | "system" | "tool">;

export type CallTranscriptProps = {
  turns: readonly CallTurn[];
  /** The agent's name, so its turns are labelled with it rather than "Agent". */
  agentName: string;
  /** True while the call is still running, which turns the live region on. */
  isLive: boolean;
  /** Shown when the transcript is empty, explaining why for this call's status. */
  emptyReason: string;
  /** The line before the first turn: "Call connected, 14:05". Null when it never connected. */
  connectedNote: string | null;
  /** The line after the last turn: "Call ended, 1:12. Agent finished." Null while it runs. */
  endedNote: string | null;
  /**
   * Draws the turns in a scroller that follows the newest one, for a call in progress. The
   * caller gives it a height. Off by default: a finished transcript flows with the page.
   */
  scrolling?: boolean;
};

/** A line in the transcript that is neither speaker: the call connecting or ending. */
function TranscriptNote({ icon, children }: { icon: IconSvgElement; children: string }) {
  return (
    <Row gap="sm" align="center" justify="center" wrap={false}>
      <Text as="span" tone="subtle">
        <Icon icon={icon} size="xs" />
      </Text>
      <Text as="span" size="xs" tone="muted">
        {children}
      </Text>
    </Row>
  );
}

export function CallTranscript({
  turns,
  agentName,
  isLive,
  emptyReason,
  connectedNote,
  endedNote,
  scrolling = false,
}: CallTranscriptProps) {
  const Container = scrolling ? TranscriptView : TranscriptList;

  if (turns.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Icon icon={Message01Icon} size="lg" />}
        title="No transcript"
        description={emptyReason}
      />
    );
  }

  return (
    // A flowing list by default, not a scroller: the page scrolls the transcript, so no
    // turn is clipped and there is no second scrollbar inside the first. `live` only
    // while the call is running, because on a finished transcript a live region is
    // re-announced on every re-render. The live call screen asks for the scroller
    // instead, which follows the newest turn until the reader scrolls up.
    <Container label="Call transcript" live={isLive}>
      {connectedNote === null ? null : (
        <TranscriptNote icon={Call02Icon}>{connectedNote}</TranscriptNote>
      )}
      {turns.map((turn) => {
        const bottleneck = turn.latency === null ? null : slowestStage(turn.latency);
        const isSlow = turn.latency !== null && turn.latency.totalMs >= SLOW_RESPONSE_MS;
        const isUnsure = turn.confidence !== null && turn.confidence < LOW_CONFIDENCE;

        /*
          Built by assignment rather than passed as JSX attributes, because
          `exactOptionalPropertyTypes` distinguishes an absent property from one set
          to `undefined`: `speaker={undefined}` does not satisfy `speaker?: string`,
          so an optional prop that may not apply has to be genuinely omitted.

          Annotated as `TranscriptTurnProps` rather than inferred, which is what
          keeps the spread below sound. AGENTS.md §3b: a JSX spread skips
          excess-property checking, so a key the primitive does not declare would
          reach the DOM and be rejected at runtime — annotating the object moves that
          check back to this literal, where it is a compile error.
        */
        const turnProps: TranscriptTurnProps = {
          role: roleForPrimitive[turn.role],
          text: turn.text,
          // Offsets from the start of the call rather than wall-clock times: a
          // transcript is read against the recording, and "00:19" is a place you can
          // scrub to where "14:32:19" is not.
          timestamp: formatOffset(turn.startMs),
          interrupted: turn.interrupted,
        };
        if (turn.role === "agent") {
          turnProps.speaker = agentName;
        }
        if (turn.latency !== null) {
          // The primitive shows a bare total. The per-stage detail below carries the
          // part that actually tells you what to fix.
          turnProps.latencyMs = turn.latency.totalMs;
        }

        return (
          <PlaybackTurn key={turn.id} turn={turnProps} startMs={turn.startMs} endMs={turn.endMs}>
            {/*
              The annotations, under the turn rather than inside it. `TranscriptTurn`
              is a primitive and knows nothing about latency stages, tool calls, or
              transcriber confidence — teaching it would make it a call component.
              Indented to the bubble's edge so each annotation reads as belonging to
              the turn above it.
            */}
            {turn.latency === null && turn.toolCalls.length === 0 && !isUnsure ? null : (
              <Row gap="sm" wrap className={turn.role === "user" ? "justify-end ps-3" : "ps-3"}>
                {turn.latency === null ? null : (
                  <Row gap="xs" wrap align="center">
                    {/*
                      The four stages, always all four. Showing only the slow one
                      would hide the shape of a turn where the time is spread evenly,
                      which is a different diagnosis.
                    */}
                    <PartsBar
                      parts={[
                        {
                          label: "heard",
                          detail: formatLatency(turn.latency.transcriberMs),
                          value: turn.latency.transcriberMs,
                          tone: "series1",
                        },
                        {
                          label: "thought",
                          detail: formatLatency(turn.latency.llmMs),
                          value: turn.latency.llmMs,
                          tone: "series2",
                        },
                        {
                          label: "spoke",
                          detail: formatLatency(turn.latency.synthesizerMs),
                          value: turn.latency.synthesizerMs,
                          tone: "series5",
                        },
                      ]}
                    />
                    {bottleneck === null ? null : (
                      // Named, and toned by whether the turn was actually slow. A
                      // dominant stage on a 400ms turn is a fact rather than a
                      // problem, and coloring it amber would train the reader to
                      // ignore the badge.
                      <Badge size="sm" tone={isSlow ? "warning" : "neutral"}>
                        <VisuallyHidden>{stageDetail(bottleneck)}</VisuallyHidden>
                        <span aria-hidden="true">{`${stageLabel(bottleneck)}-bound`}</span>
                      </Badge>
                    )}
                  </Row>
                )}

                {isUnsure ? (
                  <Badge size="sm" tone="warning">
                    {/*
                      Spelled out for a screen reader, because "62% heard" alone does
                      not say that this is the transcriber's own confidence or why it
                      matters.
                    */}
                    <VisuallyHidden>
                      {`The transcriber was only ${Math.round((turn.confidence ?? 0) * 100)} percent confident of this, which may explain the reply that follows.`}
                    </VisuallyHidden>
                    <span aria-hidden="true">
                      {`${Math.round((turn.confidence ?? 0) * 100)}% confident`}
                    </span>
                  </Badge>
                ) : null}

                {turn.language === null ? null : (
                  <Badge size="sm" tone="info">
                    {turn.language}
                  </Badge>
                )}
              </Row>
            )}

            {turn.toolCalls.length === 0 ? null : (
              <Stack gap="xs" className="ps-3">
                {turn.toolCalls.map((tool, index) => (
                  // A card rather than another bubble: a tool call is a machine event
                  // that happened *during* a turn, not a fifth speaker in the
                  // conversation.
                  <Card key={`${turn.id}-${tool.toolName}-${index}`} padding="sm" variant="sunken">
                    <Stack gap="xs">
                      <Row gap="sm" align="center" justify="between" wrap>
                        <Text as="span" size="xs" weight="medium" mono>
                          {tool.toolName}
                        </Text>
                        <Row gap="sm" align="center" wrap={false}>
                          {/*
                            The duration is toned, because this is the number that
                            explains dead air: a three-second tool call is silence
                            the caller heard.
                          */}
                          <Text
                            as="span"
                            size="xxs"
                            tabular
                            tone={tool.durationMs >= SLOW_RESPONSE_MS ? "warning" : "subtle"}
                          >
                            {formatLatency(tool.durationMs)}
                          </Text>
                          {tool.errorMessage === undefined ? null : (
                            <Badge size="sm" tone="danger">
                              Failed
                            </Badge>
                          )}
                        </Row>
                      </Row>

                      <Text size="xxs" tone="muted" mono className="wrap-anywhere">
                        {JSON.stringify(tool.arguments)}
                      </Text>

                      {tool.errorMessage === undefined ? (
                        tool.result === undefined ? null : (
                          <Text size="xxs" tone="subtle" mono className="wrap-anywhere">
                            {JSON.stringify(tool.result)}
                          </Text>
                        )
                      ) : (
                        <Text size="xxs" tone="danger">
                          {tool.errorMessage}
                        </Text>
                      )}
                    </Stack>
                  </Card>
                ))}
              </Stack>
            )}
          </PlaybackTurn>
        );
      })}
      {endedNote === null ? null : (
        <TranscriptNote icon={CallEnd01Icon}>{endedNote}</TranscriptNote>
      )}
    </Container>
  );
}
