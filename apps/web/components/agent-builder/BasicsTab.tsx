"use client";

import Link from "next/link";
import { VolumeHighIcon } from "@hugeicons/core-free-icons";
import { findProvider } from "@voxai/core";
import {
  ButtonLink,
  Box,
  Field,
  HelpText,
  Icon,
  Input,
  OptionRow,
  Row,
  Stack,
  TagInput,
  Textarea,
} from "@voxai/ui";
import { guided, TELEPHONY_GUIDANCE } from "../../lib/agent-guidance";
import { withAgentLanguage } from "../../lib/agent-languages";
import type { AgentDraft } from "./draft";
import { LanguageField } from "./LanguageField";
import { VoiceGenderField } from "./VoiceGenderField";

/**
 * Who the agent is: its name, the language it speaks, what it is for, and a summary of
 * the voice it uses.
 *
 * The voice is chosen in the Voice card, with a sample to hear first, and shown here as a
 * summary with a link there. Choosing it in two places was one place too many: two lists of
 * the same voices, kept in step by hand. The gender stays here because it decides the
 * grammar the agent uses about itself in every sentence, which is a fact about who the
 * agent is.
 */

export type BasicsTabProps = {
  draft: AgentDraft;
  /** Applies an update to the whole draft. */
  onChange: (update: (current: AgentDraft) => AgentDraft) => void;
  /** Errors from the last refused save, by dotted path from the draft's root. */
  errorFor: (path: string) => string | undefined;
};

export function BasicsTab({ draft, onChange, errorFor }: BasicsTabProps) {
  const { synthesizer } = draft.config;
  const providerName = findProvider("tts", synthesizer.provider)?.name ?? synthesizer.provider;
  const hasVoice = synthesizer.voiceId.trim() !== "";

  return (
    <Stack gap="lg">
      <Row gap="lg" align="start" stackOnMobile>
        <Field
          label="Name"
          hint="Unique within the workspace."
          required
          error={errorFor("name")}
          className="flex-1"
        >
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

        <Box className="flex-1">
          <LanguageField
            value={draft.config.primaryLanguage}
            transcriberLanguage={draft.config.transcriber.language}
            onChange={(tag) =>
              onChange((current) => ({
                ...current,
                config: withAgentLanguage(current.config, tag),
              }))
            }
            error={errorFor("config.primaryLanguage") ?? errorFor("config.transcriber.language")}
          />
        </Box>
      </Row>

      <Field
        {...guided(TELEPHONY_GUIDANCE.additionalLanguages)}
        error={errorFor("config.additionalLanguages")}
      >
        {(control) => (
          <TagInput
            {...control}
            value={draft.config.additionalLanguages}
            onChange={(next) =>
              onChange((current) => ({
                ...current,
                config: { ...current.config, additionalLanguages: [...next] },
              }))
            }
            placeholder="hi-IN"
            maxTags={10}
            itemNoun="language tag"
            normalize={(raw) => (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : null)}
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

      <Stack gap="sm">
        <OptionRow
          icon={<Icon icon={VolumeHighIcon} size="sm" />}
          title={hasVoice ? (synthesizer.voiceName ?? synthesizer.voiceId) : "No voice chosen"}
          description={
            hasVoice
              ? `${providerName} · ${synthesizer.model}`
              : "Without a voice the agent cannot speak, and this cannot be saved."
          }
          trailing={
            <ButtonLink as={Link} href="#voice" variant="secondary" size="sm">
              {hasVoice ? "Change voice" : "Choose a voice"}
            </ButtonLink>
          }
        />
        {errorFor("config.synthesizer.voiceId") === undefined ? null : (
          <HelpText tone="error" role="alert">
            {errorFor("config.synthesizer.voiceId")}
          </HelpText>
        )}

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
        <HelpText>Speed, latency and the provider are under Voice.</HelpText>
      </Stack>
    </Stack>
  );
}
