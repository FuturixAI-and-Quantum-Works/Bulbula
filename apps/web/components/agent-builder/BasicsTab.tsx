"use client";

import { Field, Fieldset, HelpText, Input, Stack, Textarea } from "@voxai/ui";
import { CONVERSATION_GUIDANCE, guided, LLM_GUIDANCE } from "../../lib/agent-guidance";
import { withAgentLanguage } from "../../lib/agent-languages";
import type { ChecklistItem } from "./checklist";
import type { AgentDraft } from "./draft";
import { LanguageField } from "./LanguageField";
import { ReadinessChecklist } from "./ReadinessChecklist";
import { VoiceGenderField } from "./VoiceGenderField";
import { VoicePicker } from "./VoicePicker";

/**
 * The essentials of an agent on one page: what it is called, what language it speaks,
 * how it sounds, how it opens, and what it is told.
 *
 * These used to sit on five tabs, the language alone on two, and a new agent was set up
 * by visiting each in turn. They are gathered here, under a checklist of what is still
 * missing, and the other tabs keep the same fields with their finer settings. Both edit
 * the same draft, so a change made in either place shows in the other.
 */

export type BasicsTabProps = {
  draft: AgentDraft;
  /** Applies an update to the whole draft. */
  onChange: (update: (current: AgentDraft) => AgentDraft) => void;
  /** Errors from the last refused save, by dotted path from the draft's root. */
  errorFor: (path: string) => string | undefined;
  checklist: readonly ChecklistItem[];
};

export function BasicsTab({ draft, onChange, errorFor, checklist }: BasicsTabProps) {
  const { synthesizer, conversation } = draft.config;

  return (
    <Stack gap="xxl">
      <ReadinessChecklist items={checklist} />

      <Fieldset legend="Agent" hint="What it is called in this workspace.">
        <Field label="Name" hint="Unique within the workspace." required error={errorFor("name")}>
          {(control) => (
            <Input
              {...control}
              maxLength={100}
              value={draft.name}
              onChange={(event) => {
                const name = event.target.value;
                onChange((current) => ({ ...current, name }));
              }}
            />
          )}
        </Field>

        <Field
          label="Description"
          hint="Shown in the agent list. Never spoken to a caller."
          error={errorFor("description")}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              maxLength={500}
              value={draft.description}
              onChange={(event) => {
                const description = event.target.value;
                onChange((current) => ({ ...current, description }));
              }}
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset legend="Language and voice" hint="What the agent speaks, and how it sounds.">
        <LanguageField
          value={draft.config.primaryLanguage}
          transcriberLanguage={draft.config.transcriber.language}
          onChange={(tag) =>
            onChange((current) => ({ ...current, config: withAgentLanguage(current.config, tag) }))
          }
          error={errorFor("config.primaryLanguage") ?? errorFor("config.transcriber.language")}
        />

        <VoicePicker
          provider={synthesizer.provider}
          voiceId={synthesizer.voiceId}
          voiceName={synthesizer.voiceName}
          error={errorFor("config.synthesizer.voiceId")}
          onSelect={(voice) =>
            onChange((current) => ({
              ...current,
              config: {
                ...current.config,
                synthesizer: { ...current.config.synthesizer, ...voice },
              },
            }))
          }
        />

        <VoiceGenderField
          value={synthesizer.voiceGender}
          onChange={(voiceGender) =>
            onChange((current) => ({
              ...current,
              config: {
                ...current.config,
                synthesizer: { ...current.config.synthesizer, voiceGender },
              },
            }))
          }
          error={errorFor("config.synthesizer.voiceGender")}
        />

        <HelpText>The voice provider, speed and latency settings are on the Voice tab.</HelpText>
      </Fieldset>

      <Fieldset legend="Greeting" hint="The first thing the caller hears.">
        <Field
          {...guided(CONVERSATION_GUIDANCE.welcomeMessage)}
          error={errorFor("config.conversation.welcomeMessage")}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              maxLength={1000}
              placeholder="Hello, this is Ada at Northwind Deliveries. How can I help?"
              value={conversation.welcomeMessage}
              onChange={(event) => {
                const welcomeMessage = event.target.value;
                onChange((current) => ({
                  ...current,
                  config: {
                    ...current.config,
                    conversation: { ...current.config.conversation, welcomeMessage },
                  },
                }));
              }}
            />
          )}
        </Field>
        {conversation.welcomeMessage.trim() === "" ? (
          <HelpText>
            With no greeting the agent stays silent until the caller speaks. On an outbound call
            that means silence the moment they pick up.
          </HelpText>
        ) : null}
      </Fieldset>

      <Fieldset legend="Prompt" hint="Who the agent is, what it knows, and what it must never do.">
        <Field {...guided(LLM_GUIDANCE.systemPrompt)} required error={errorFor("systemPrompt")}>
          {(control) => (
            <Textarea
              {...control}
              rows={10}
              placeholder={
                "You are Ada, the support line for Northwind Deliveries.\n\nIf the caller asks for a refund, transfer to a person rather than promising one."
              }
              value={draft.systemPrompt}
              onChange={(event) => {
                const systemPrompt = event.target.value;
                onChange((current) => ({ ...current, systemPrompt }));
              }}
            />
          )}
        </Field>
        <HelpText>
          The Prompt tab has more room, and a note you can add to the prompt for a single call.
        </HelpText>
      </Fieldset>
    </Stack>
  );
}
