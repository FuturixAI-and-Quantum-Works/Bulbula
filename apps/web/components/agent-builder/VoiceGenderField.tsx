"use client";

import type { SynthesizerConfig } from "@voxai/core";
import { Field, SegmentedControl, type SegmentedOption } from "@voxai/ui";
import { guided, VOICE_GUIDANCE } from "../../lib/agent-guidance";

/**
 * Whether the voice is a woman's or a man's, so the agent speaks of itself in matching
 * grammar. Shown beside the voice, on the editor's Voice and models card and in the create page.
 */

/** "Not set" leaves the grammar to the model, which is the only choice for an unknown voice. */
const VOICE_GENDER_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "unset", label: "Not set" },
] as const satisfies readonly SegmentedOption<string>[];

export type VoiceGenderFieldProps = {
  value: SynthesizerConfig["voiceGender"];
  onChange: (next: SynthesizerConfig["voiceGender"]) => void;
  error: string | undefined;
};

export function VoiceGenderField({ value, onChange, error }: VoiceGenderFieldProps) {
  return (
    <Field {...guided(VOICE_GUIDANCE.voiceGender)} error={error}>
      {() => (
        <SegmentedControl
          label={VOICE_GUIDANCE.voiceGender.label}
          // "neutral" has no button: no catalogue voice is described that way, and it
          // means the same as "Not set" to the agent.
          value={value === undefined || value === "neutral" ? "unset" : value}
          options={VOICE_GENDER_OPTIONS}
          onChange={(next) => onChange(next === "unset" ? undefined : next)}
        />
      )}
    </Field>
  );
}
