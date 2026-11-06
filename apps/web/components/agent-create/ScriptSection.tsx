"use client";

import { Field, HighlightedTextarea, SectionCard, Stack } from "@voxai/ui";
import { templateById, type AgentTemplateId } from "../../lib/agent-templates";

/**
 * What the agent says first, and the instructions for the rest of the call.
 *
 * Both arrive written from the template, so the card is reading and adjusting rather than
 * writing from nothing. A `{variable}` in either is marked, because it is filled in on every
 * call and is not words the agent says.
 */

export type ScriptSectionProps = {
  templateId: AgentTemplateId;
  language: string;
  greeting: string;
  prompt: string;
  greetingError: string | undefined;
  promptError: string | undefined;
  onGreeting: (greeting: string) => void;
  onPrompt: (prompt: string) => void;
};

export function ScriptSection({
  templateId,
  language,
  greeting,
  prompt,
  greetingError,
  promptError,
  onGreeting,
  onPrompt,
}: ScriptSectionProps) {
  const template = templateById(templateId);
  return (
    <SectionCard
      id="says"
      title="What it says"
      description={
        template.id === "blank"
          ? "Write the first line and the instructions yourself."
          : `Written from the ${template.title} template. Edit either one.`
      }
    >
      <Stack gap="lg">
        <Field
          label="First line"
          hint="Spoken as soon as the caller picks up."
          required
          error={greetingError}
        >
          {(control) => (
            <HighlightedTextarea
              {...control}
              rows={2}
              maxLength={1000}
              lang={language.startsWith("hi") ? "hi" : language}
              value={greeting}
              onChange={(event) => onGreeting(event.target.value)}
            />
          )}
        </Field>

        <Field
          label="Instructions"
          hint="Write it the way you would brief a new receptionist. Say who the agent works for and what they do. Text in {braces} is filled in on every call."
          required
          error={promptError}
        >
          {(control) => (
            <HighlightedTextarea
              {...control}
              rows={12}
              maxLength={24000}
              value={prompt}
              onChange={(event) => onPrompt(event.target.value)}
            />
          )}
        </Field>
      </Stack>
    </SectionCard>
  );
}
