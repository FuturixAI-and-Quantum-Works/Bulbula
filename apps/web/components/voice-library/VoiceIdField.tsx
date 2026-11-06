"use client";

import { Disclosure, Field, Input, PlayButton } from "@voxai/ui";
import type { PlaybackOf } from "./use-voice-playback";

/**
 * A voice id typed by hand, for a voice no list holds.
 *
 * A cloned or custom voice is not in a provider's public catalogue, and a provider that
 * will not list voices has nothing to browse, yet the agent still needs its voice. So the
 * id can be typed here and heard before it is chosen, which is the one thing a bare id
 * field cannot do.
 */

const MAX_VOICE_ID_LENGTH = 200;

export type VoiceIdFieldProps = {
  value: string;
  onChange: (voiceId: string) => void;
  playback: PlaybackOf;
  onPlay: () => void;
};

export function VoiceIdField({ value, onChange, playback, onPlay }: VoiceIdFieldProps) {
  return (
    <Disclosure label="Enter a voice id by hand">
      <Field
        label="Voice id"
        hint="Exactly as the provider names it. Use this for a cloned or custom voice."
      >
        {(control) => (
          <Input
            {...control}
            mono
            placeholder="Voice id"
            maxLength={MAX_VOICE_ID_LENGTH}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            endAction={
              value.trim() === "" ? undefined : (
                <PlayButton
                  size="sm"
                  state={playback.status}
                  subject={value.trim()}
                  onPress={onPlay}
                />
              )
            }
          />
        )}
      </Field>
    </Disclosure>
  );
}
