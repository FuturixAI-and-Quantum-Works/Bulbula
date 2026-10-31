"use client";

import { Badge, Field, Row, Stack, Text, Textarea } from "@voxai/ui";
import { guided, LLM_GUIDANCE } from "../../lib/agent-guidance";

/**
 * The system prompt and its per-call suffix.
 *
 * The prompt is the highest-leverage text in the whole configuration: every other
 * setting adjusts how the model says something, and the prompt decides what it says
 * at all. It gets its own card and the most room for that reason.
 *
 * The prompt is held outside the model config because it is its own database column,
 * so this takes it as plain props rather than as a config section.
 */

export type PromptTabProps = {
  systemPrompt: string;
  onSystemPromptChange: (next: string) => void;
  systemPromptError?: string | undefined;
  suffix: string | undefined;
  onSuffixChange: (next: string | undefined) => void;
  suffixError?: string | undefined;
  /** The agent's language, so a Hindi prompt is set on the line height Devanagari needs. */
  languageTag: string;
};

/** What the form refuses beyond, from the save action. */
const MAX_PROMPT_LENGTH = 24_000;

/**
 * The same pattern the engine fills from the call's context, so the chips name exactly the
 * placeholders that will be replaced and none that will be spoken as written.
 */
const VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function variablesIn(text: string): string[] {
  return [...new Set([...text.matchAll(VARIABLE)].map((match) => match[0]))];
}

export function PromptTab({
  systemPrompt,
  onSystemPromptChange,
  systemPromptError,
  suffix,
  onSuffixChange,
  suffixError,
  languageTag,
}: PromptTabProps) {
  const variables = variablesIn(systemPrompt);

  return (
    <Stack gap="lg">
      <Stack gap="sm">
        <Field {...guided(LLM_GUIDANCE.systemPrompt)} required error={systemPromptError}>
          {(control) => (
            <Textarea
              {...control}
              lang={languageTag}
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
        <Row gap="sm" align="center" justify="between">
          <Row gap="sm" align="center">
            <Text as="span" size="xs" tone="subtle">
              Variables used
            </Text>
            {variables.length === 0 ? (
              <Text as="span" size="xs" tone="subtle">
                none. Write one in braces, such as {"{caller_name}"}, and the call fills it in.
              </Text>
            ) : (
              variables.map((name) => (
                <Badge key={name} size="sm" tone="neutral">
                  {name}
                </Badge>
              ))
            )}
          </Row>
          <Text
            as="span"
            size="xs"
            tone={systemPrompt.length > MAX_PROMPT_LENGTH ? "danger" : "subtle"}
            mono
          >
            {systemPrompt.length.toLocaleString("en-US")} / {MAX_PROMPT_LENGTH.toLocaleString("en-US")}
          </Text>
        </Row>
      </Stack>

      <Field {...guided(LLM_GUIDANCE.systemPromptSuffix)} error={suffixError}>
        {(control) => (
          <Textarea
            {...control}
            lang={languageTag}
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
    </Stack>
  );
}
