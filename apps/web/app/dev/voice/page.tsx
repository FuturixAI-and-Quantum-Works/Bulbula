"use client";

import { useEffect, useState } from "react";
import {
  AgentStateIndicator,
  AudioLevelMeter,
  Box,
  Card,
  CallStatusDot,
  Divider,
  DtmfKeypad,
  Heading,
  LiveWaveform,
  MessageBubble,
  Row,
  ShimmeringText,
  Stack,
  Text,
  TranscriptTurn,
  TranscriptView,
  VoiceBar,
  VoiceOrb,
  WaveformScrubber,
  type AgentState,
} from "@voxai/ui";

/**
 * Development-only gallery for the voice primitives.
 *
 * Its real value is that these are the components whose failures are invisible.
 * A canvas that draws nothing looks exactly like one that is idle, and an orb
 * whose color token resolves to nothing looks like a design choice. Rendering all
 * of them on one page, with levels animating, is the only way to see that.
 *
 * The level and state values run off a timer so the reactive components can be
 * reviewed without a microphone or a live call.
 */

/**
 * Fixed frames for the two components that fill their container rather than
 * sizing to content. Without a height the transcript collapses to nothing and the
 * vertical meter renders as a dash — both of which have happened.
 */
const TRANSCRIPT_FRAME = "h-80";
const METER_FRAME = "h-32";

/** Sample peaks, so the scrubber has a waveform without a real recording. */
const samplePeaks = Array.from({ length: 160 }, (_, index) => {
  // A shaped curve rather than pure noise, so the drawn waveform reads as speech
  // with pauses instead of a uniform block.
  const envelope = Math.sin((index / 160) * Math.PI * 3) * 0.5 + 0.5;
  const detail = Math.sin(index * 1.7) * 0.3 + 0.7;
  return Math.min(1, Math.max(0.04, envelope * detail));
});

const agentStates = ["idle", "listening", "thinking", "talking"] as const;

export default function VoiceGalleryPage() {
  const [level, setLevel] = useState(0.3);
  const [voiceBarMuted, setVoiceBarMuted] = useState(false);
  const [state, setState] = useState<AgentState>("listening");
  const [currentTime, setCurrentTime] = useState(42);
  const [pressed, setPressed] = useState<string[]>([]);

  // Drives the reactive components off a timer so they can be reviewed without a
  // microphone or a live call.
  useEffect(() => {
    const timer = setInterval(() => {
      setLevel(Math.random() * 0.85 + 0.05);
    }, 140);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setState((current) => {
        const next = agentStates.indexOf(current) + 1;
        return agentStates[next % agentStates.length] ?? "idle";
      });
    }, 2400);
    return () => clearInterval(timer);
  }, []);

  return (
    <Box as="main" className="mx-auto max-w-(--container-page) px-4 py-12">
      <Stack gap="xxxl">
        <Stack gap="sm">
          <Text eyebrow size="xs" tone="muted">
            Development only
          </Text>
          <Heading level={1}>Voice primitives</Heading>
          <Text tone="muted" prose>
            The components that make this a voice product. Levels and agent state animate on a timer
            so you can review the reactive ones without a microphone.
          </Text>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Agent state</Heading>
          <Text size="sm" tone="muted">
            Cycling automatically. Each state is a different construction rather than a different
            hue, so it survives without color vision.
          </Text>
          <Row gap="xxl" wrap>
            {agentStates.map((each) => (
              <AgentStateIndicator key={each} state={each} level={level} />
            ))}
          </Row>
          <Row gap="xxl" wrap>
            <AgentStateIndicator state={state} level={level} large />
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Voice orb</Heading>
          <Text size="sm" tone="muted">
            Five stacked gradient layers and no `filter: blur()` anywhere, so the ambient motion
            costs nothing to composite. The largest is deliberately oversized to check it shrinks
            rather than forcing the page sideways.
          </Text>
          <Row gap="xxl" wrap>
            <VoiceOrb state="idle" size="sm" />
            <VoiceOrb state="listening" level={level} size="md" />
            <VoiceOrb state="thinking" size="md" />
            <VoiceOrb state="talking" level={level} size="lg" />
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Live waveform</Heading>
          <Text size="sm" tone="muted">
            Idle without a stream, which is the state it holds until a call connects.
          </Text>
          <Card padding="lg">
            <LiveWaveform bars={48} label="Caller audio" />
          </Card>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Recording scrubber</Heading>
          <Card padding="lg">
            <WaveformScrubber
              peaks={samplePeaks}
              duration={252}
              currentTime={currentTime}
              onSeek={setCurrentTime}
            />
          </Card>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Level meters</Heading>
          <Row gap="xxl" align="end" wrap>
            <Box className={METER_FRAME}>
              <AudioLevelMeter level={level} orientation="vertical" label="Inbound level" />
            </Box>
            <Stack gap="lg" grow>
              <AudioLevelMeter level={level} label="Inbound level" />
              <AudioLevelMeter level={level * 0.6} segments={24} label="Outbound level" />
            </Stack>
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Call status</Heading>
          <Row gap="xl" wrap>
            <CallStatusDot status="queued" label="Queued" />
            <CallStatusDot status="ringing" label="Ringing" />
            <CallStatusDot status="in_progress" label="In progress" />
            <CallStatusDot status="completed" label="Completed" />
            <CallStatusDot status="no_answer" label="No answer" />
            <CallStatusDot status="busy" label="Busy" />
            <CallStatusDot status="failed" label="Failed" />
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Transcript</Heading>
          <Card padding="none" className={TRANSCRIPT_FRAME}>
            <TranscriptView label="Call transcript" live>
              <TranscriptTurn
                role="system"
                text="Call connected to +1 415 555 0134."
                timestamp="00:00"
              />
              <TranscriptTurn
                role="agent"
                text="Hi, this is Ada from Northwind Support. How can I help today?"
                timestamp="00:01"
                latencyMs={420}
              />
              <TranscriptTurn
                role="user"
                text="Yeah, hi. I ordered a desk lamp about two weeks ago and it still hasn't turned up."
                timestamp="00:06"
              />
              <TranscriptTurn
                role="agent"
                text="Sorry about that. Let me pull up the order. Can I take the order number?"
                timestamp="00:11"
                latencyMs={380}
              />
              <TranscriptTurn
                role="user"
                text="It's, uh, hold on. Four four nine two one."
                timestamp="00:16"
              />
              <TranscriptTurn
                role="tool"
                text="lookup_order({ orderId: '44921' }) → shipped, arriving Thursday"
                timestamp="00:19"
              />
              <TranscriptTurn
                role="agent"
                text="Thanks. That one shipped Monday and it's due Thursday. I can send"
                timestamp="00:21"
                latencyMs={510}
                interrupted
              />
              <TranscriptTurn role="user" text="Thursday's fine, thanks." timestamp="00:24" />
              <TranscriptTurn
                role="agent"
                text="Great. I'll text you the tracking link now"
                timestamp="00:26"
                streaming
              />
            </TranscriptView>
          </Card>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Voice bar</Heading>
          <Text size="sm" tone="muted">
            One control for a call: idle, connecting, live, and muted. The keyboard button turns
            into a chevron and opens a text box when the call is live.
          </Text>
          <Row gap="lg" align="start" wrap>
            <Box className="w-full max-w-sm">
              <VoiceBar
                phase="idle"
                label="Order support"
                isMuted={false}
                onToggleMute={() => undefined}
                onToggleCall={() => undefined}
                onSendText={() => undefined}
              />
            </Box>
            <Box className="w-full max-w-sm">
              <VoiceBar
                phase="connecting"
                label="Order support"
                isMuted={false}
                onToggleMute={() => undefined}
                onToggleCall={() => undefined}
                onSendText={() => undefined}
              />
            </Box>
            <Box className="w-full max-w-sm">
              <VoiceBar
                phase="live"
                label="Order support"
                isMuted={voiceBarMuted}
                onToggleMute={() => setVoiceBarMuted((muted) => !muted)}
                onToggleCall={() => undefined}
                onSendText={() => undefined}
              />
            </Box>
          </Row>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Shimmering text and messages</Heading>
          <Row gap="xl" wrap align="center">
            <Text size="lg">
              <ShimmeringText>Connecting…</ShimmeringText>
            </Text>
            <Text size="lg">
              <ShimmeringText>Checking availability…</ShimmeringText>
            </Text>
          </Row>
          <Stack gap="sm" className="max-w-xl">
            <MessageBubble role="agent" avatar="OS">
              Hello, this is Order support. How can I help?
            </MessageBubble>
            <MessageBubble role="user">Where is my order? It was due on Monday.</MessageBubble>
            <MessageBubble role="agent" avatar="OS" variant="flat">
              Let me check that for you. It shipped on Monday and is due on Thursday. I can text you
              the tracking link now if you like.
            </MessageBubble>
          </Stack>
        </Stack>

        <Divider />

        <Stack gap="lg">
          <Heading level={2}>Keypad</Heading>
          <Row gap="xxl" align="start" wrap>
            <DtmfKeypad onPress={(key) => setPressed((keys) => [...keys, key].slice(-12))} />
            <Stack gap="sm">
              <Text size="sm" tone="muted">
                Sent
              </Text>
              <Text mono size="lg">
                {pressed.length === 0 ? "nothing yet" : pressed.join(" ")}
              </Text>
              <Text size="xs" tone="subtle">
                Type on your keyboard too. Digits, star, and hash all work.
              </Text>
            </Stack>
          </Row>
        </Stack>
      </Stack>
    </Box>
  );
}
