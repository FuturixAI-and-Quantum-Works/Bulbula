"use client";

import { Badge, Divider, HelpText, SectionCard, Stack } from "@voxai/ui";
import { applyStack, stackOf, type StackSlots } from "../../lib/stack-presets";
import { StackSummary } from "../stack/StackSummary";
import { VoiceSection } from "../voice-library";
import { withVoice, withVoiceGender } from "./config-edits";
import type { AgentDraft } from "./draft";
import { useEditorActions } from "./editor-actions";
import { EDITOR_CARD_LABELS } from "./editor-places";
import type { ConfigUpdate } from "./use-agent-draft";
import { VoiceGenderField } from "./VoiceGenderField";

/**
 * Voice and models: the speech-to-text, model and text-to-speech an agent runs on, and the
 * voice it speaks with.
 *
 * The voice leads, as one row with its play button, because it is what people come back to
 * change. The models are one summary line under it whose Change button opens the pickers in
 * a sheet. A voice belongs to its provider, and changing that provider clears the voice,
 * which is `applyStack`'s job. The gender sits with the voice because it decides the grammar
 * the agent uses about itself in every sentence.
 */

export type StackCardProps = {
  draft: AgentDraft;
  updateConfig: ConfigUpdate;
  /** Registry ids of the providers this workspace has a credential for. */
  connectedProviders: readonly string[];
  errorFor: (path: string) => string | undefined;
  isEdited: boolean;
};

/** The stack's own fields, which the section has no place to show an error for. */
const STACK_PATHS = [
  "config.transcriber.provider",
  "config.transcriber.model",
  "config.llm.provider",
  "config.llm.model",
  "config.synthesizer.provider",
  "config.synthesizer.model",
] as const;

export function StackCard({
  draft,
  updateConfig,
  connectedProviders,
  errorFor,
  isEdited,
}: StackCardProps) {
  const { config } = draft;
  const stack = stackOf(config);
  const { connect } = useEditorActions();

  return (
    <SectionCard
      id="voice"
      title={EDITOR_CARD_LABELS.voice}
      aside={
        isEdited ? (
          <Badge size="sm" tone="warning">
            Edited
          </Badge>
        ) : undefined
      }
    >
      <Stack gap="lg">
        <Stack gap="md">
          <VoiceSection
            tts={stack.tts}
            connectedProviders={connectedProviders}
            language={config.primaryLanguage}
            greeting={config.conversation.welcomeMessage}
            value={{
              voiceId: config.synthesizer.voiceId,
              voiceName: config.synthesizer.voiceName,
              voiceGender: config.synthesizer.voiceGender,
            }}
            onChange={(selection) => updateConfig((current) => withVoice(current, selection))}
            error={errorFor("config.synthesizer.voiceId")}
          />
          <VoiceGenderField
            value={config.synthesizer.voiceGender}
            onChange={(gender) => updateConfig((current) => withVoiceGender(current, gender))}
            error={errorFor("config.synthesizer.voiceGender")}
          />
        </Stack>
        <Divider />
        <Stack gap="sm">
          <StackSummary
            value={stack}
            onChange={(next: StackSlots) => updateConfig((current) => applyStack(current, next))}
            connectedProviders={connectedProviders}
            language={config.primaryLanguage}
            actions={connect}
          />
          {STACK_PATHS.map((path) =>
            errorFor(path) === undefined ? null : (
              <HelpText key={path} tone="error" role="alert">
                {errorFor(path)}
              </HelpText>
            ),
          )}
        </Stack>
      </Stack>
    </SectionCard>
  );
}
