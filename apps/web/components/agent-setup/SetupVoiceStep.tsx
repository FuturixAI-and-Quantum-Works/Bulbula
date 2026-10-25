"use client";

import { Callout, Field, Stack, Textarea } from "@voxai/ui";
import { VoicePicker } from "../agent-builder/VoicePicker";
import type { SetupState } from "./setup-state";

/**
 * Step two: how the agent sounds and what it says.
 *
 * The greeting and instructions arrive written from the template, with the business's
 * name in them, so the step is reading and adjusting rather than writing from nothing.
 * The voice list is the provider's own, for the agent's language.
 */

export type SetupVoiceStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  /** The voice provider setup chose, or null when the workspace has none connected. */
  voiceProvider: string | null;
  errors: {
    voice: string | undefined;
    greeting: string | undefined;
    prompt: string | undefined;
  };
};

export function SetupVoiceStep({ state, onChange, voiceProvider, errors }: SetupVoiceStepProps) {
  return (
    <Stack gap="xl">
      {voiceProvider === null ? (
        <Callout tone="warning" title="No voice provider connected">
          Connect one on the Connections page, such as Sarvam or ElevenLabs, to choose a voice.
        </Callout>
      ) : (
        <VoicePicker
          provider={voiceProvider}
          voiceId={state.voice.voiceId}
          voiceName={state.voice.voiceName ?? undefined}
          onSelect={(voice) =>
            onChange({
              voice: {
                voiceId: voice.voiceId,
                voiceName: voice.voiceName ?? null,
                voiceGender: voice.voiceGender,
              },
            })
          }
          error={errors.voice}
        />
      )}

      <Field
        label="First thing it says"
        hint="Played the moment the call connects. Keep it to one or two sentences."
        required
        error={errors.greeting}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={2}
            maxLength={1000}
            value={state.greeting}
            onChange={(event) => onChange({ greeting: event.target.value, greetingEdited: true })}
          />
        )}
      </Field>

      <Field
        label="Instructions"
        hint="What the agent does on a call, step by step, and what it must never do. Written for you from the template; change anything."
        required
        error={errors.prompt}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={14}
            maxLength={24000}
            value={state.prompt}
            onChange={(event) => onChange({ prompt: event.target.value, promptEdited: true })}
          />
        )}
      </Field>
    </Stack>
  );
}
