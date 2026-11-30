"use client";

import { Button, PlayButton, Row, ShimmeringText, Stack, Text, VoiceAvatar } from "@voxai/ui";
import type { PlaybackOf } from "./use-voice-playback";

/**
 * The voice the agent has now, as one row: its face, its name, who provides it, a play
 * control that says the first line in it, and the button that opens the library.
 *
 * Hearing the voice is the one preview that helps a decision, so it stays on the row. The
 * waveform, the four suggestions and the invitation card that used to sit around it all
 * said the same thing in more space; the library sheet holds the other voices now.
 *
 * With no voice chosen the row says so and its button becomes the primary action, since an
 * agent without a voice cannot be created.
 */

export type CurrentVoiceProps = {
  /** Empty while no voice is chosen. */
  voiceId: string;
  name: string;
  /** Language, gender and provider on one line. */
  detail: string;
  playback: PlaybackOf;
  onToggle: () => void;
  onBrowse: () => void;
};

export function CurrentVoice({
  voiceId,
  name,
  detail,
  playback,
  onToggle,
  onBrowse,
}: CurrentVoiceProps) {
  const hasVoice = voiceId !== "";

  return (
    <Row gap="md" align="center" wrap={false}>
      <VoiceAvatar seed={hasVoice ? voiceId : "choose a voice"} size="md" />
      <Stack gap="none" grow className="min-w-0">
        <Text size="sm" weight="medium" truncate>
          {hasVoice ? name : "No voice yet"}
        </Text>
        {/* Wraps rather than cuts off: on a phone the hint is the whole point of the row. */}
        <Text size="sm" tone="subtle">
          {!hasVoice ? (
            "Pick one to hear it say your first line."
          ) : playback.status === "loading" ? (
            <ShimmeringText>Generating the first line…</ShimmeringText>
          ) : (
            detail
          )}
        </Text>
      </Stack>
      {hasVoice ? (
        <PlayButton state={playback.status} subject={name} onPress={onToggle} />
      ) : null}
      <Button variant={hasVoice ? "secondary" : "primary"} size="sm" onClick={onBrowse}>
        {hasVoice ? "Change voice" : "Choose a voice"}
      </Button>
    </Row>
  );
}
