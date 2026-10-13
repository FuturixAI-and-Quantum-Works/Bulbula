"use client";

import { Field, Fieldset, Textarea } from "@voxai/ui";
import { guided, LLM_GUIDANCE } from "../../lib/agent-guidance";

/**
 * The system prompt and its per-call suffix.
 *
 * The prompt is the highest-leverage text in the whole configuration: every other
 * setting adjusts how the model says something, and the prompt decides what it says
 * at all. It gets its own tab and the most room for that reason.
 *
 * The prompt is held outside the model config because it is its own database column,
 * so this tab takes it as plain props rather than as a config section.
 */

export type PromptTabProps = {
  systemPrompt: string;
  onSystemPromptChange: (next: string) => void;
  systemPromptError?: string | undefined;
  suffix: string | undefined;
  onSuffixChange: (next: string | undefined) => void;
  suffixError?: string | undefined;
};

export function PromptTab({
  systemPrompt,
  onSystemPromptChange,
  systemPromptError,
  suffix,
  onSuffixChange,
  suffixError,
}: PromptTabProps) {
  return (
    <Fieldset
      legend="Prompt"
      hint="Who the agent is and what it must never do, written for speech."
    >
      <Field {...guided(LLM_GUIDANCE.systemPrompt)} required error={systemPromptError}>
        {(control) => (
          <Textarea
            {...control}
            // Tall by default. A prompt is the one field on this screen someone
            // works in for ten minutes at a stretch, and a three-line box turns
            // that into scrolling through a keyhole.
            rows={16}
            placeholder={
              "You are Ada, the support line for Northwind Deliveries.\n\nKeep replies to one or two sentences. Ask one question at a time.\n\nIf the caller asks for a refund, transfer to a person rather than promising one."
            }
            value={systemPrompt}
            onChange={(event) => onSystemPromptChange(event.target.value)}
          />
        )}
      </Field>

      <Field {...guided(LLM_GUIDANCE.systemPromptSuffix)} error={suffixError}>
        {(control) => (
          <Textarea
            {...control}
            rows={3}
            maxLength={4000}
            placeholder="Today is a public holiday, so deliveries are not running."
            value={suffix ?? ""}
            onChange={(event) => {
              const next = event.target.value;
              // Cleared to undefined rather than an empty string, so an emptied
              // field is absent from the config rather than stored as a blank
              // instruction appended to every prompt.
              onSuffixChange(next === "" ? undefined : next);
            }}
          />
        )}
      </Field>
    </Fieldset>
  );
}
