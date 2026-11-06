"use client";

import { useId } from "react";
import { Card, HelpText, Label, Row, SegmentedControl, Stack, Textarea } from "@voxai/ui";
import { VOICE_SAMPLE_MAX_CHARACTERS } from "../../lib/voice-sample";
import type { SampleMode } from "./voice-text";

/**
 * The line the voices are asked to say, and whether every voice says it.
 *
 * "Sample" plays a provider's own recording where it has one and speaks the line only for
 * voices without one. "My greeting" speaks the line in every voice, so the choice is
 * judged on the words the agent will actually open with. The hint says which is which,
 * because the wait that comes with a spoken line is otherwise a surprise.
 */

const MODE_OPTIONS = [
  { value: "clip", label: "Sample" },
  { value: "greeting", label: "My greeting" },
] as const;

const HINTS = {
  clip: "Voices without a sample from their provider are spoken live from this text, so there is a short wait. Choose My greeting to hear every voice say it.",
  greeting:
    "Every voice speaks this text, so there is a short wait while each one is made. Choose Sample to hear a provider's own recording where there is one.",
} as const satisfies Record<SampleMode, string>;

export type HearThemSayProps = {
  mode: SampleMode;
  onModeChange: (mode: SampleMode) => void;
  text: string;
  onTextChange: (text: string) => void;
  language: string;
};

export function HearThemSay({
  mode,
  onModeChange,
  text,
  onTextChange,
  language,
}: HearThemSayProps) {
  const textId = useId();
  return (
    <Card variant="sunken" padding="md">
      <Stack gap="sm">
        <Row gap="md" justify="between">
          <Label htmlFor={textId}>Hear them say</Label>
          <SegmentedControl
            label="What the voices say"
            options={MODE_OPTIONS}
            value={mode}
            onChange={onModeChange}
          />
        </Row>
        <Textarea
          id={textId}
          rows={2}
          lang={language}
          maxLength={VOICE_SAMPLE_MAX_CHARACTERS}
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
        />
        <HelpText>{HINTS[mode]}</HelpText>
      </Stack>
    </Card>
  );
}
