import Link from "next/link";
import {
  ArrowRight02Icon,
  CallIncoming01Icon,
  CallOutgoing01Icon,
  GlobeIcon,
} from "@hugeicons/core-free-icons";
import {
  Aura,
  Box,
  Card,
  DescriptionList,
  Heading,
  Icon,
  Row,
  Stack,
  Status,
  Text,
  TextLink,
  VoiceOrb,
  type AgentState,
  type DescriptionItem,
  type IconSvgElement,
} from "@voxai/ui";
import type { CallDirection } from "@voxai/core";
import {
  callDirectionLabel,
  callStatusLabel,
  callStatusTone,
  WEB_CALL_ENDPOINT,
} from "../lib/call-display";
import { formatLatency, formatShortDateTime } from "../lib/format";
import type { CallDetail, CallTurn } from "../lib/queries/calls";
import { CallTranscript } from "./CallTranscript";
import { ElapsedTime } from "./ElapsedTime";
import { PhoneNumber } from "./PhoneNumber";

/**
 * A call that is happening now: the agent as a voice on the aura, the facts about the
 * call beside it, and the transcript following the conversation as it grows.
 *
 * Shown by the call page in place of the finished-call layout, from the same query, so
 * the one address opens whichever the call currently is. The page re-queries on a timer
 * while a call is live, which is what makes the transcript grow here.
 *
 * ## What is left out
 *
 * There is no End call button. The engine has no route that stops a running call, and a
 * button that sent a request nothing answers would be the worst kind of control: one that
 * looks as though it worked. Stopping a call is done from the carrier or by the call ending.
 */

/** Per-direction glyph, beside the direction word. */
const directionIcon = {
  inbound: CallIncoming01Icon,
  outbound: CallOutgoing01Icon,
  web: GlobeIcon,
} as const satisfies Record<CallDirection, IconSvgElement>;

/** What the header says the call is doing: "Inbound call to", "Outbound call by". */
const directionPhrase = {
  inbound: "Inbound call to",
  outbound: "Outbound call by",
  web: "Test call with",
} as const satisfies Record<CallDirection, string>;

/** The words under the agent's name, for the state the orb is drawn in. */
const stateWord = {
  idle: "Waiting",
  listening: "Listening",
  thinking: "Thinking",
  talking: "Speaking",
} as const satisfies Record<AgentState, string>;

/**
 * What the orb shows, read from who spoke last.
 *
 * The engine does not stream its own state to the dashboard, so this is an inference from
 * the transcript and not a measurement: after the agent's turn it is speaking, after the
 * caller's it is working out a reply, and a call that has not connected is waiting. It
 * follows the conversation to within a refresh, which is what a glance needs.
 */
function agentState(status: CallDetail["status"], last: CallTurn | undefined): AgentState {
  if (status !== "in_progress" || last === undefined) return "idle";
  if (last.role === "agent") return "talking";
  if (last.role === "user") return "thinking";
  return "listening";
}

/** The middle of the replies so far, or null before there is one. */
function typicalReplyMs(turns: readonly CallTurn[]): number | null {
  const totals = turns
    .flatMap((turn) => (turn.latency === null ? [] : [turn.latency.totalMs]))
    .toSorted((a, b) => a - b);
  const middle = Math.floor(totals.length / 2);
  return totals[middle] ?? null;
}

export type LiveCallViewProps = {
  call: CallDetail;
  turns: readonly CallTurn[];
  timeZone: string;
  /** The server's clock, so the first paint of the running clock matches the browser's. */
  now: Date;
  /** How many other calls are live right now. */
  otherLive: number;
  /** Shown while the transcript has no turns, explaining why for this status. */
  emptyReason: string;
};

export function LiveCallView({
  call,
  turns,
  timeZone,
  now,
  otherLive,
  emptyReason,
}: LiveCallViewProps) {
  const counterparty = call.direction === "inbound" ? call.fromNumber : call.toNumber;
  const ours = call.direction === "inbound" ? call.toNumber : call.fromNumber;
  const since = call.startedAt ?? call.createdAt;
  const state = agentState(call.status, turns.at(-1));
  const reply = typicalReplyMs(turns);

  const facts: DescriptionItem[] = [
    {
      term: call.direction === "outbound" ? "Callee" : "Caller",
      value: (
        <PhoneNumber
          value={counterparty}
          fallback={call.direction === "web" ? WEB_CALL_ENDPOINT : "Unknown number"}
        />
      ),
    },
    { term: "Direction", value: callDirectionLabel(call.direction) },
    {
      term: "Our number",
      value: (
        <PhoneNumber
          value={ours}
          fallback={call.direction === "web" ? WEB_CALL_ENDPOINT : "Not recorded"}
        />
      ),
    },
    { term: "Carrier", value: call.telephonyProvider },
    {
      term: "Agent",
      value: (
        <Text as="span" size="sm">
          <TextLink as={Link} href={`/agents/${call.agentId}`}>
            {call.agentName}
          </TextLink>
          {/* The version the call started with, which is the one its answers came from. */}
          <Text as="span" size="xs" tone="subtle" mono>
            {` · v${call.agentVersion}`}
          </Text>
        </Text>
      ),
    },
  ];

  return (
    <>
      <Stack as="header" gap="sm">
        <Heading level={1} size="xl">
          {call.direction === "web" ? (
            `Test call with ${call.agentName}`
          ) : (
            <PhoneNumber value={counterparty} fallback="Unknown number" size="figure" />
          )}
        </Heading>
        <Row gap="md" align="center" wrap>
          <Status tone={callStatusTone(call.status)}>{callStatusLabel(call.status)}</Status>
          <Row gap="xs" align="center" wrap={false}>
            <Text as="span" tone="muted">
              <Icon icon={directionIcon[call.direction]} size="sm" />
            </Text>
            <Text as="span" size="sm" tone="muted">
              {`${directionPhrase[call.direction]} `}
              <TextLink as={Link} href={`/agents/${call.agentId}`} tone="muted">
                {call.agentName}
              </TextLink>
            </Text>
          </Row>
          <Text as="span" size="sm" tone="muted">
            {`Started ${formatShortDateTime(since, timeZone)}`}
          </Text>
        </Row>
      </Stack>

      <Box className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        {/* The voice moment: the orb on the aura, with the facts on a card above it. */}
        <Box as="aside" aria-label="Call status" className="lg:col-span-1">
          <Aura className="rounded-xl border border-border-default">
            <Stack gap="lg" align="center" className="px-4 pb-4 pt-8">
              <VoiceOrb state={state} size="md" label={`${call.agentName}: ${stateWord[state]}`} />

              <Card padding="sm" className="w-full">
                <Stack gap="md">
                  <Row gap="md" align="center" justify="between" wrap={false}>
                    <Stack gap="xs" className="min-w-0">
                      <Text weight="medium">{call.agentName}</Text>
                      <Text size="sm" tone="muted">
                        {stateWord[state]}
                      </Text>
                    </Stack>
                    <Stack gap="xs" align="end">
                      <Text eyebrow size="xs" tone="subtle">
                        Elapsed
                      </Text>
                      <ElapsedTime
                        since={since.toISOString()}
                        asOf={now.toISOString()}
                        size="figure"
                        tone="live"
                      />
                    </Stack>
                  </Row>

                  <DescriptionList layout="split" items={facts} />

                  {otherLive === 0 ? null : (
                    <Text size="sm">
                      <TextLink as={Link} href="/calls" tone="accent">
                        {`${otherLive === 1 ? "1 other call is" : `${otherLive} other calls are`} live. See all calls`}
                        <Icon icon={ArrowRight02Icon} size="xs" />
                      </TextLink>
                    </Text>
                  )}
                </Stack>
              </Card>
            </Stack>
          </Aura>
        </Box>

        {/* The transcript, following the call. It scrolls inside the card and stays on the newest turn until the reader scrolls up. */}
        <Card padding="none" className="overflow-hidden lg:col-span-2">
          <Stack gap="none">
            <Row
              gap="md"
              align="center"
              justify="between"
              wrap
              className="border-b border-b-border-default px-6 py-4"
            >
              <Heading level={2} size="lg">
                Transcript
              </Heading>
              <Text size="xs" tone="muted">
                Updates as the call goes on. Scroll up to pause following.
              </Text>
            </Row>

            <Box className="h-table-viewport">
              <CallTranscript
                scrolling
                turns={turns}
                agentName={call.agentName}
                isLive
                emptyReason={emptyReason}
                connectedNote={
                  call.startedAt === null || turns[0]?.role === "system"
                    ? null
                    : `Call connected, ${formatShortDateTime(call.startedAt, timeZone)}`
                }
                endedNote={null}
              />
            </Box>

            <Row
              gap="lg"
              align="center"
              wrap
              className="border-t border-t-border-default bg-background-sunken px-6 py-3"
            >
              <Text as="span" size="xs" tone="muted">
                {"Exchanges "}
                <Text as="span" size="data" mono tone="default">
                  {String(call.turnCount === 0 ? turns.length : call.turnCount)}
                </Text>
              </Text>
              <Text as="span" size="xs" tone="muted">
                {"Typical reply "}
                <Text as="span" size="data" mono tone="default">
                  {reply === null ? "–" : formatLatency(reply)}
                </Text>
              </Text>
              <Box className="ms-auto">
                <Status tone="live" size="sm">
                  Following the call
                </Status>
              </Box>
            </Row>
          </Stack>
        </Card>
      </Box>
    </>
  );
}
