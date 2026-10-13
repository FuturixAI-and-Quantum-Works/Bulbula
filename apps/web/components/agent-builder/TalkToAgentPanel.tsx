"use client";

import Link from "next/link";
import {
  Call02Icon,
  CallEnd01Icon,
  InformationCircleIcon,
  Mic01Icon,
  MicOff01Icon,
} from "@hugeicons/core-free-icons";
import type { TurnLatency } from "@voxai/core";
import {
  AgentStateIndicator,
  Badge,
  Button,
  ButtonLink,
  Callout,
  Card,
  Divider,
  Icon,
  LiveWaveform,
  Row,
  Stack,
  Text,
  TranscriptTurn,
  TranscriptView,
  VoiceOrb,
  type BadgeTone,
} from "@voxai/ui";
import { describeEnd, type TestCallState } from "../../lib/test-call/call-state";
import { describeFailure } from "../../lib/test-call/failure";
import type { TestCallSession } from "./test-call";

/**
 * The "Talk to agent" panel: an orb, a live transcript, and the controls to start, mute and
 * end a call from the browser.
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
  /** Edits in the form that a call would not include. */
  hasUnsavedChanges: boolean;
  /** The saved version has no voice, so a call could not speak. */
  isMissingVoice: boolean;
};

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

function statusTone(call: TestCallState): BadgeTone {
  switch (call.phase) {
    case "live":
      return "success";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

function latencyDetail(latency: TurnLatency): string {
  return `Transcriber ${latency.transcriberMs}ms, model ${latency.llmMs}ms, voice ${latency.synthesizerMs}ms. The stages overlap, so they do not add up to the total.`;
}

export function TalkToAgentPanel({
  agentName,
  session,
  liveVersion,
  hasUnsavedChanges,
  isMissingVoice,
}: TalkToAgentPanelProps) {
  const { call } = session;
  const unavailableReason =
    session.availability.status === "unavailable" ? session.availability.reason : null;
  const isInCall = session.phase === "connecting" || session.phase === "live";
  const startBlockedReason =
    liveVersion === null
      ? "Save a version first. A test call runs the saved version."
      : isMissingVoice
        ? "Choose a voice and save first. Without one the agent cannot speak."
        : null;
  const startNote =
    unavailableReason !== null || isInCall
      ? null
      : (startBlockedReason ??
        (hasUnsavedChanges
          ? "Unsaved changes are not in the call. It runs the saved version."
          : null));

  const failureCopy = call.phase === "failed" ? describeFailure(call.failure) : null;
  const orbLevel = session.agentState === "listening" ? session.microphoneLevel : session.level;

  return (
    <Card as="section" aria-label="Talk to agent" padding="none" className="overflow-hidden">
      <Stack gap="none">
        <Row gap="sm" align="center" justify="between" className="px-4 py-3">
          <Stack gap="none" className="min-w-0">
            <Text size="sm" weight="semibold">
              Talk to agent
            </Text>
            <Text size="xs" tone="muted" truncate>
              {liveVersion === null ? agentName : `${agentName} · version ${liveVersion}`}
            </Text>
          </Stack>
          <Badge size="sm" tone={statusTone(call)}>
            {call.phase === "live" && call.isMuted ? "Live, muted" : statusLabel[call.phase]}
          </Badge>
        </Row>

        <Divider />

        <Stack gap="md" align="center" className="px-4 py-4">
          <VoiceOrb
            state={session.agentState}
            level={orbLevel}
            size="sm"
            label={`${agentName} is ${session.agentState}`}
          />
          <AgentStateIndicator state={session.agentState} level={session.level} />
          <LiveWaveform
            tone="user"
            label="Your microphone level"
            paused={!isInCall}
            {...(session.microphone === undefined ? {} : { stream: session.microphone })}
          />
        </Stack>

        <Divider />

        <Stack gap="none" className="h-64">
          {session.turns.length === 0 ? (
            <Stack gap="xs" align="center" justify="center" className="h-full px-6 text-center">
              <Text size="sm" weight="medium">
                The transcript appears here
              </Text>
              <Text size="xs" tone="muted">
                {isInCall
                  ? "Say something. Each turn shows up as it is said."
                  : "Start a call and speak. Each turn shows up as it is said."}
              </Text>
            </Stack>
          ) : (
            <TranscriptView label="Test call transcript" live={isInCall}>
              {session.turns.map((turn) => (
                <TranscriptTurn
                  key={turn.id}
                  role={turn.role}
                  text={turn.text}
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

        <Stack gap="sm" className="p-4">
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

          {startNote === null ? null : (
            <Text id={START_NOTE_ID} size="xs" tone="muted">
              {startNote}
            </Text>
          )}

          {isInCall ? (
            <Row gap="sm">
              <Button
                variant="secondary"
                size="lg"
                disabled={session.phase !== "live"}
                startIcon={<Icon icon={session.isMuted ? MicOff01Icon : Mic01Icon} />}
                onClick={session.toggleMute}
              >
                {session.isMuted ? "Unmute" : "Mute"}
              </Button>
              <Button
                variant="danger"
                size="lg"
                className="flex-1"
                startIcon={<Icon icon={CallEnd01Icon} />}
                onClick={session.end}
              >
                {session.phase === "live" ? "End call" : "Cancel"}
              </Button>
            </Row>
          ) : (
            <Button
              variant="voice"
              size="lg"
              fullWidth
              startIcon={<Icon icon={Call02Icon} />}
              disabled={unavailableReason !== null || startBlockedReason !== null}
              aria-describedby={startNote === null ? undefined : START_NOTE_ID}
              onClick={session.start}
            >
              {call.phase === "idle" ? "Talk to agent" : "Talk again"}
            </Button>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
