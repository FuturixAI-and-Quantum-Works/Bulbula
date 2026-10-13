"use client";

import { Call02Icon, CallEnd01Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import {
  AgentStateIndicator,
  Badge,
  Button,
  Callout,
  Card,
  Icon,
  LiveWaveform,
  Row,
  Stack,
  Text,
  TranscriptTurn,
  TranscriptView,
  VoiceOrb,
} from "@voxai/ui";
import type { TestCallPhase, TestCallSession } from "./test-call";

/**
 * The "Talk to agent" panel: an orb, a waveform and a live transcript, with one button
 * to start a call from the browser.
 *
 * It draws a `TestCallSession` and holds no call logic, so the in-browser call can be
 * wired in by passing a different session; see `test-call.ts`. Every state is laid out
 * here, including the ones nothing can reach yet, so that wiring changes the data and
 * not the design.
 *
 * Two honest notes sit above the button instead of in a tooltip. A call tests the
 * agent's *saved* version, so unsaved edits are not what the caller will hear, and the
 * panel says so the moment there are any. A missing voice is said too, because a call
 * with no voice would connect and then say nothing.
 */

export type TalkToAgentPanelProps = {
  agentName: string;
  session: TestCallSession;
  /** The live version the call would run, or null while the agent has never been saved. */
  liveVersion: number | null;
  /** Edits in the form that a call would not include. */
  hasUnsavedChanges: boolean;
  /** The agent has no voice, so a call could not speak. */
  isMissingVoice: boolean;
};

const phaseCopy = {
  idle: "Ready",
  connecting: "Connecting",
  live: "Live",
  ended: "Ended",
} satisfies Record<TestCallPhase, string>;

export function TalkToAgentPanel({
  agentName,
  session,
  liveVersion,
  hasUnsavedChanges,
  isMissingVoice,
}: TalkToAgentPanelProps) {
  const isUnavailable = session.availability.status === "unavailable";
  const isInCall = session.phase === "connecting" || session.phase === "live";
  const needsSavedVersion = liveVersion === null;

  const startBlockedReason = needsSavedVersion
    ? "Save a version first. A test call runs the saved version."
    : isMissingVoice
      ? "Choose a voice and save first. Without one the agent cannot speak."
      : null;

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
          <Badge size="sm" tone={session.phase === "live" ? "success" : "neutral"}>
            {isUnavailable ? "Coming soon" : phaseCopy[session.phase]}
          </Badge>
        </Row>

        <Stack gap="md" align="center" className="px-4 py-4 border-y border-border-subtle">
          {/*
            The orb sits at its small size: this is a side panel, and the large orb is
            for a screen that is only a call. Dimmed while unavailable so it reads as a
            preview of the surface rather than something that has stopped working.
          */}
          <VoiceOrb
            state={session.agentState}
            level={session.level}
            size="sm"
            label={`${agentName} is ${session.agentState}`}
            {...(isUnavailable ? { className: "opacity-60" } : {})}
          />
          <AgentStateIndicator state={session.agentState} level={session.level} />
          <LiveWaveform
            tone="user"
            label="Your microphone level"
            paused={!isInCall}
            {...(session.microphone === undefined ? {} : { stream: session.microphone })}
          />
        </Stack>

        <Stack gap="none" className="h-64">
          {session.turns.length === 0 ? (
            <Stack gap="xs" align="center" justify="center" className="h-full px-6 text-center">
              <Text size="sm" weight="medium">
                The transcript appears here
              </Text>
              <Text size="xs" tone="muted">
                Each thing you and the agent say is written out as it is spoken.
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
                />
              ))}
            </TranscriptView>
          )}
        </Stack>

        <Stack gap="sm" className="p-4 border-t border-border-subtle">
          {session.availability.status === "unavailable" ? (
            <Callout
              tone="info"
              title="Browser test calls are not available yet"
              icon={<Icon icon={InformationCircleIcon} size="sm" />}
            >
              {session.availability.reason}
            </Callout>
          ) : null}

          {!isUnavailable && startBlockedReason !== null ? (
            <Text size="xs" tone="muted">
              {startBlockedReason}
            </Text>
          ) : null}

          {!isUnavailable && startBlockedReason === null && hasUnsavedChanges ? (
            <Text size="xs" tone="muted">
              Your unsaved edits are not in the call. Save a version to hear them.
            </Text>
          ) : null}

          {isInCall ? (
            <Button
              variant="danger"
              fullWidth
              startIcon={<Icon icon={CallEnd01Icon} />}
              onClick={session.end}
            >
              End call
            </Button>
          ) : (
            <Button
              variant="voice"
              fullWidth
              startIcon={<Icon icon={Call02Icon} />}
              disabled={isUnavailable || startBlockedReason !== null}
              onClick={session.start}
            >
              Talk to agent
            </Button>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
