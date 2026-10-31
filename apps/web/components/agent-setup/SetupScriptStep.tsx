"use client";

import { Card, Field, HighlightedTextarea, Stack } from "@voxai/ui";
import type { SetupState } from "./setup-state";

/**
 * Step three: what the agent says first, and the instructions for the rest of the call.
 *
 * Both arrive written from the template, with the business's name in them, so the step
 * is reading and adjusting rather than writing from nothing. A `{variable}` in either is
 * marked, because it is filled in on every call and is not words the agent says.
 */

export type SetupScriptStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  errors: {
    greeting: string | undefined;
    prompt: string | undefined;
  };
};

export function SetupScriptStep({ state, onChange, errors }: SetupScriptStepProps) {
  return (
    <Card padding="lg" as="section" aria-label="Greeting and instructions">
      <Stack gap="lg">
        <Field
          label="First thing it says"
          hint="Played the moment the call connects. One or two sentences."
          required
          error={errors.greeting}
        >
          {(control) => (
            <HighlightedTextarea
              {...control}
              rows={2}
              maxLength={1000}
              lang={state.language.startsWith("hi") ? "hi" : state.language}
              value={state.greeting}
              onChange={(event) => onChange({ greeting: event.target.value, greetingEdited: true })}
            />
          )}
        </Field>

        <Field
          label="Instructions"
          hint="What it does on a call, and what it must never do. Text in {braces} is filled in on every call."
          required
          error={errors.prompt}
        >
          {(control) => (
            <HighlightedTextarea
              {...control}
              rows={15}
              maxLength={24000}
              value={state.prompt}
              onChange={(event) => onChange({ prompt: event.target.value, promptEdited: true })}
            />
          )}
        </Field>
      </Stack>
    </Card>
  );
}
