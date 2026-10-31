"use client";

import { Field, HelpText, Stack, Textarea } from "@voxai/ui";
import { CONVERSATION_GUIDANCE, guided } from "../../lib/agent-guidance";

/**
 * The first thing the caller hears.
 *
 * The greeting sits beside the agent's name and voice rather than under Conversation,
 * because setting up an agent means writing it, and the timing around it (the delay, and
 * ignoring talk over it) is a tuning detail that stays with the other conversation
 * settings.
 */

export type GreetingTabProps = {
  value: string;
  onChange: (next: string) => void;
  /** The agent's language, so a Hindi greeting is set on the line height Devanagari needs. */
  languageTag: string;
  error: string | undefined;
};

export function GreetingTab({ value, onChange, languageTag, error }: GreetingTabProps) {
  return (
    <Stack gap="sm">
      <Field {...guided(CONVERSATION_GUIDANCE.welcomeMessage)} error={error}>
        {(control) => (
          <Textarea
            {...control}
            lang={languageTag}
            rows={3}
            maxLength={1000}
            placeholder="Hello, this is Ada at Northwind Deliveries. How can I help?"
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </Field>

      {/*
        An empty greeting is legal and means the agent waits for the caller to speak
        first. That is right for some inbound agents and wrong for every outbound one,
        so it is stated rather than left to be discovered on a call.
      */}
      {value.trim() === "" ? (
        <HelpText>
          With no greeting the agent stays silent until the caller speaks. On an outbound call that
          means dead air the moment they pick up.
        </HelpText>
      ) : null}
      <HelpText>
        The greeting delay and whether the agent ignores talk over it are under Conversation.
      </HelpText>
    </Stack>
  );
}
