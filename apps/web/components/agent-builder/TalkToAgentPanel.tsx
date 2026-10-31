"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  Alert01Icon,
  Call02Icon,
  CallEnd01Icon,
  InformationCircleIcon,
  Mic01Icon,
  MicOff01Icon,
} from "@hugeicons/core-free-icons";
import type { TurnLatency } from "@voxai/core";
import {
  AgentStateIndicator,
  Aura,
  Button,
  ButtonLink,
  Callout,
  Card,
  DescriptionList,
  Divider,
  Heading,
  Icon,
  Row,
  ShimmeringText,
  Stack,
  Status,
  Text,
  TranscriptTurn,
  TranscriptView,
  VoiceOrb,
  type StatusTone,
} from "@voxai/ui";
import { describeEnd, type TestCallState } from "../../lib/test-call/call-state";
import { describeFailure } from "../../lib/test-call/failure";
import type { TestCallSession } from "./test-call";

/**
 * The test-call panel. At rest it is a card beside the form: the orb, one button, and what
 * a call would run. Once a call starts it opens out into the live voice moment: the orb
 * with the state and the running time, the transcript, and the mute and end controls.
 *
 * It draws a `TestCallSession` and holds no call logic; `useTestCall` supplies the session.
 *
 * Two honest notes sit above the button instead of in a tooltip. A call runs the agent's
 * saved version, so unsaved edits are not what the caller will hear, and the panel says so
 * as soon as there are any. An agent that was never saved cannot be called at all.
 */

export type TalkToAgentPanelProps = {
  agentName: string;
  session: TestCallSession;
  /** The live version the call would run, or null while the agent has never been saved. */
  liveVersion: number | null;
  /** How many edits in the form a call would not include. */
  unsavedChangeCount: number;
  /** The saved version has no voice, so a call could not speak. */
  isMissingVoice: boolean;
  /** When the live version was saved, ready to read, or null before it can be known. */
  savedAtLabel: string | null;
  /** The saved voice and its provider, such as "Ananya, Sarvam". */
  voiceLabel: string | null;
};

/** Whether the panel shows the call rather than the card at rest. */
export function isCallView(session: TestCallSession): boolean {
  return session.phase !== "idle";
}

const statusLabel = {
  idle: "Ready",
  requesting_microphone: "Waiting for microphone",
  creating_call: "Starting",
  connecting: "Connecting",
  live: "Live",
  ended: "Ended",
  failed: "Stopped",
} satisfies Record<TestCallState["phase"], string>;

const START_NOTE_ID = "talk-to-agent-start-note";

function statusTone(call: TestCallState): StatusTone {
  switch (call.phase) {
    case "live":
      return "live";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

function latencyDetail(latency: TurnLatency): string {
  return `Transcriber ${latency.transcriberMs}ms, model ${latency.llmMs}ms, voice ${latency.synthesizerMs}ms. The stages overlap, so they do not add up to the total.`;
}

/** Seconds as minutes and seconds, such as "1:34". */
function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The running time of a live call. Mounted when the call goes live and gone when it ends,
 * so each call starts from zero without any state to reset.
 */
function CallTimer() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <Text
      as="span"
      size="md"
      weight="semibold"
      tone="live"
      mono
      role="timer"
      aria-label={`Elapsed ${Math.floor(seconds / 60)} minutes ${seconds % 60} seconds`}
    >
      {formatElapsed(seconds)}
    </Text>
  );
}

export function TalkToAgentPanel({
  agentName,
  session,
  liveVersion,
  unsavedChangeCount,
  isMissingVoice,
  savedAtLabel,
  voiceLabel,
}: TalkToAgentPanelProps) {
  const titleId = useId();
  const { call } = session;
  const unavailableReason =
    session.availability.status === "unavailable" ? session.availability.reason : null;
  const isInCall = session.phase === "connecting" || session.phase === "live";
  const isExpanded = isCallView(session);
  const startBlockedReason =
    liveVersion === null
      ? "Save the agent first. A test call uses its saved settings."
      : isMissingVoice
        ? "Choose a voice and save first. Without one the agent cannot speak."
        : null;
  const startNote =
    unavailableReason !== null
      ? null
      : (startBlockedReason ??
        (unsavedChangeCount > 0
          ? `You have ${unsavedChangeCount === 1 ? "1 unsaved change" : `${unsavedChangeCount} unsaved changes`}. They are not in the call. Save them first to hear them.`
          : null));

  const failureCopy = call.phase === "failed" ? describeFailure(call.failure) : null;
  const orbLevel = session.agentState === "listening" ? session.microphoneLevel : session.level;
  const status = (
    <Status tone={statusTone(call)} size="sm">
      {call.phase === "live" && call.isMuted ? "Live, muted" : statusLabel[call.phase]}
    </Status>
  );

  const callouts = (
    <>
      {unavailableReason === null ? null : (
        <Callout
          tone="info"
          title="Test calls are not available here"
          icon={<Icon icon={InformationCircleIcon} size="sm" />}
        >
          {unavailableReason}
        </Callout>
      )}

      {failureCopy === null ? null : (
        <Callout
          live
          tone={failureCopy.tone}
          title={failureCopy.title}
          action={
            failureCopy.fix === "provider_settings" ? (
              <ButtonLink as={Link} href="/connections" variant="secondary" size="sm">
                Open Connections
              </ButtonLink>
            ) : undefined
          }
        >
          {failureCopy.body}
        </Callout>
      )}

      {call.phase === "ended" && call.reason.hangupReason !== "caller_hangup" ? (
        <Callout
          live
          tone={call.reason.hangupReason === "provider_failure" ? "danger" : "info"}
          title="Call ended"
        >
          {describeEnd(call.reason)}
        </Callout>
      ) : null}
    </>
  );

  if (!isExpanded) {
    return (
      <Card as="section" aria-labelledby={titleId} padding="none" className="overflow-hidden">
        <Aura className="flex flex-col items-center gap-2 px-5 pb-4 pt-5">
          <Row justify="end" className="w-full">
            {status}
          </Row>
          <VoiceOrb
            state={session.agentState}
            level={orbLevel}
            size="md"
            label={`${agentName} is ${session.agentState}`}
          />
          <Heading level={2} size="sm" id={titleId}>
            Test call
          </Heading>
          <Text size="sm" tone="muted" className="text-center">
            Talk to {agentName} from this browser. It uses your microphone.
          </Text>
        </Aura>

        <Stack gap="md" className="px-5 pb-5 pt-4">
          {callouts}

          <Button
            variant="voice"
            size="lg"
            fullWidth
            startIcon={<Icon icon={Mic01Icon} />}
            disabled={unavailableReason !== null || startBlockedReason !== null}
            aria-describedby={startNote === null ? undefined : START_NOTE_ID}
            onClick={session.start}
          >
            Test call
          </Button>

          {startNote === null ? null : (
            <Row gap="sm" align="start" id={START_NOTE_ID}>
              <Icon icon={Alert01Icon} size="sm" />
              <Text size="xs" tone="warning" className="min-w-0 flex-1">
                {startNote}
              </Text>
            </Row>
          )}

          {liveVersion === null ? null : (
            <DescriptionList
              layout="stacked"
              items={[
                {
                  term: "Runs",
                  value: (
                    <Text as="span" size="xs">
                      v{liveVersion}
                      {savedAtLabel === null ? "" : `, saved ${savedAtLabel}`}
                    </Text>
                  ),
                },
                ...(voiceLabel === null
                  ? []
                  : [
                      {
                        term: "Voice",
                        value: (
                          <Text as="span" size="xs">
                            {voiceLabel}
                          </Text>
                        ),
                      },
                    ]),
              ]}
            />
          )}

          <Card variant="sunken" padding="md">
            <Stack gap="xs" align="center" className="text-center">
              <Text size="sm" weight="medium">
                The transcript appears here
              </Text>
              <Text size="xs" tone="subtle">
                Start a call and speak. Each turn shows up as it is said.
              </Text>
            </Stack>
          </Card>
        </Stack>
      </Card>
    );
  }

  return (
    <Card as="section" aria-labelledby={titleId} padding="none" className="overflow-hidden">
      <Stack gap="none">
        <Aura className="flex items-center gap-5 px-6 py-5">
          <VoiceOrb
            state={session.agentState}
            level={orbLevel}
            size="md"
            label={`${agentName} is ${session.agentState}`}
          />
          <Stack gap="sm" className="min-w-0">
            <Row gap="sm" align="center">
              <Heading level={2} size="sm" id={titleId}>
                Test call
              </Heading>
              {status}
            </Row>
            <Row gap="sm" align="center">
              <AgentStateIndicator state={session.agentState} level={session.level} />
              {call.phase === "live" ? <CallTimer /> : null}
            </Row>
            <Text size="xs" tone="muted">
              {isInCall
                ? "Using your microphone. Interrupt it at any time, as a caller would."
                : "The call is over. The transcript stays here until you start another."}
            </Text>
          </Stack>
        </Aura>

        <Divider />

        <Stack gap="none" className="h-test-log">
          {session.turns.length === 0 ? (
            <Stack gap="xs" align="center" justify="center" className="h-full px-6 text-center">
              <Text size="sm" weight="medium">
                {isInCall ? "Nothing said yet" : "No one spoke on this call"}
              </Text>
              {isInCall ? (
                <Text size="xs" tone="muted">
                  <ShimmeringText>Listening… say something</ShimmeringText>
                </Text>
              ) : null}
            </Stack>
          ) : (
            <TranscriptView label="Test call transcript" live={isInCall}>
              {session.turns.map((turn) => (
                <TranscriptTurn
                  key={turn.id}
                  role={turn.role}
                  text={turn.text}
                  speaker={turn.role === "agent" ? agentName : "You"}
                  streaming={turn.isStreaming}
                  interrupted={turn.wasInterrupted}
                  latencyMs={turn.latency?.totalMs}
                  latencyDetail={
                    turn.latency === undefined ? undefined : latencyDetail(turn.latency)
                  }
                />
              ))}
            </TranscriptView>
          )}
        </Stack>

        <Divider />

        <Stack gap="sm" className="bg-background-sunken px-5 py-4">
          {callouts}
          {isInCall ? (
            <Row gap="md" align="center">
              <Button
                variant="secondary"
                aria-pressed={session.isMuted}
                disabled={session.phase !== "live"}
                startIcon={<Icon icon={session.isMuted ? MicOff01Icon : Mic01Icon} />}
                onClick={session.toggleMute}
              >
                {session.isMuted ? "Unmute" : "Mute"}
              </Button>
              <Text size="xs" tone="subtle" tabular>
                {session.turns.length === 1 ? "1 turn" : `${session.turns.length} turns`}
              </Text>
              <Button
                variant="danger"
                className="ms-auto"
                startIcon={<Icon icon={CallEnd01Icon} />}
                onClick={session.end}
              >
                End call
              </Button>
            </Row>
          ) : (
            <Row gap="md" align="center">
              <Text size="xs" tone="subtle" tabular>
                {session.turns.length === 1 ? "1 turn" : `${session.turns.length} turns`}
              </Text>
              <Button
                variant="voice"
                className="ms-auto"
                startIcon={<Icon icon={Call02Icon} />}
                disabled={unavailableReason !== null || startBlockedReason !== null}
                onClick={session.start}
              >
                Call again
              </Button>
            </Row>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
