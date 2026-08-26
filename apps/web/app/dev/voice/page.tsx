"use client";

import { useEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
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
  Row,
  Stack,
  Text,
  TranscriptTurn,
  TranscriptView,
  VoiceOrb,
  WaveformScrubber,
  type AgentState,
} from "@voxai/ui";
import { size, space } from "@voxai/tokens/space.stylex";

/**
 * Development-only gallery for the voice primitives.
 *
 * Same purpose as the primitives gallery: `tsc` does not run StyleX's Babel pass,
 * so rendering every component here makes `next build` compile all of them. It
 * matters more for these, because a canvas component that draws nothing looks
 * identical to one that is simply idle.
 *
 * The level and state values animate on a timer so the reactive components can be
 * reviewed without a microphone.
 */

const styles = stylex.create({
  page: {
    maxWidth: size.measurePage,
    marginInline: "auto",
    paddingBlock: space.xxxl,
    paddingInline: space.lg,
  },
  orbRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: space.xxl,
    alignItems: "center",
  },
  transcriptFrame: {
    height: "20rem",
  },
  meterFrame: {
    height: "8rem",
  },
});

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
    <Box as="main" style={styles.page}>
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
          <Box style={styles.orbRow}>
            <VoiceOrb state="idle" size="sm" />
            <VoiceOrb state="listening" level={level} size="md" />
            <VoiceOrb state="thinking" size="md" />
            <VoiceOrb state="talking" level={level} size="lg" />
          </Box>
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
            <Box style={styles.meterFrame}>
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
          <Card padding="none" style={styles.transcriptFrame}>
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
