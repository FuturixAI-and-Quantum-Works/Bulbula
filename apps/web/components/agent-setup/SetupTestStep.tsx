"use client";

import { Mic01Icon } from "@hugeicons/core-free-icons";
import { findProvider } from "@voxai/core";
import {
  AgentStateIndicator,
  Aura,
  Button,
  Heading,
  Icon,
  ReviewRow,
  RowList,
  Stack,
  Text,
  VoiceOrb,
} from "@voxai/ui";
import { languageLabel } from "../../lib/agent-languages";
import { formatPhoneNumber } from "../../lib/format";
import type { PhoneNumberOption } from "../../lib/agent-queries";
import { templateById } from "../../lib/agent-templates";
import {
  STEP_ABILITIES,
  STEP_PHONE,
  STEP_PURPOSE,
  STEP_SCRIPT,
  STEP_VOICE,
  type SetupState,
} from "./setup-state";

/**
 * Step six: a last look at every answer, each with the way back to change it, and a
 * test call.
 *
 * A call runs on saved settings, so the test call saves the agent first and then opens
 * it, where the browser call is ready. The panel says so, so nobody expects a call
 * before anything has been created.
 */

export type SetupTestStepProps = {
  state: SetupState;
  /** The voice provider setup chose, for "Provided by". */
  voiceProvider: string | null;
  numbers: readonly PhoneNumberOption[];
  /** Names of the apps the agent will use. */
  appNames: readonly string[];
  onGoToStep: (index: number) => void;
  onTestCall: () => void;
  isCreating: boolean;
  /** Creating is not possible, because a provider the agent needs is not connected. */
  isBlocked: boolean;
};

function ChangeButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-label={label} onClick={onClick}>
      Change
    </Button>
  );
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function SetupTestStep({
  state,
  voiceProvider,
  numbers,
  appNames,
  onGoToStep,
  onTestCall,
  isCreating,
  isBlocked,
}: SetupTestStepProps) {
  const template = templateById(state.templateId);
  const providerName =
    voiceProvider === null ? null : (findProvider("tts", voiceProvider)?.name ?? voiceProvider);
  const gender = state.voice.voiceGender;

  const on = [
    state.transfer === undefined ? null : "transfers to a person",
    state.calendar === undefined ? null : "books appointments",
    state.knowledgeBaseIds.length === 0 ? null : "answers from your documents",
    appNames.length === 0 ? null : `uses ${appNames.join(", ")}`,
    state.toolIds.length === 0
      ? null
      : `${state.toolIds.length} custom ${state.toolIds.length === 1 ? "tool" : "tools"}`,
    state.webSearch ? "searches the web" : null,
  ].filter((entry) => entry !== null);
  const off = [
    state.knowledgeBaseIds.length === 0 ? "knowledge bases" : null,
    appNames.length === 0 ? "apps" : null,
    state.toolIds.length === 0 ? "tools" : null,
    state.webSearch ? null : "web search",
  ].filter((entry) => entry !== null);

  const number = numbers.find((candidate) => candidate.id === state.inboundNumberId);
  const carrierName = findProvider("telephony", state.telephonyProvider)?.name ?? null;
  const instructionLines = state.prompt.split("\n").filter((line) => line.trim() !== "").length;
  const language =
    state.secondLanguage === null
      ? languageLabel(state.language)
      : `${languageLabel(state.language)}, also ${languageLabel(state.secondLanguage)}`;

  return (
    <Stack gap="md">
      <RowList label="Your choices">
        <ReviewRow
          term="Purpose"
          action={
            <ChangeButton
              label="Change the purpose, name and language"
              onClick={() => onGoToStep(STEP_PURPOSE)}
            />
          }
        >
          <Text size="sm" weight="medium">
            {template.title}
          </Text>
          <Text size="xs" tone="subtle">
            {[state.name, state.business.trim() === "" ? null : state.business.trim(), language]
              .filter((part) => part !== null)
              .join(" · ")}
          </Text>
        </ReviewRow>

        <ReviewRow
          term="Voice"
          action={<ChangeButton label="Change the voice" onClick={() => onGoToStep(STEP_VOICE)} />}
        >
          <Text size="sm" weight="medium">
            {state.voice.voiceName ?? state.voice.voiceId}
          </Text>
          <Text size="xs" tone="subtle">
            {[
              gender === undefined ? null : sentenceCase(gender),
              providerName === null ? null : `Provided by ${providerName}`,
            ]
              .filter((part) => part !== null)
              .join(" · ")}
          </Text>
        </ReviewRow>

        <ReviewRow
          term="Script"
          action={
            <ChangeButton label="Change the script" onClick={() => onGoToStep(STEP_SCRIPT)} />
          }
        >
          <Text
            size={state.language.startsWith("hi") ? "hindi" : "sm"}
            lang={state.language.startsWith("hi") ? "hi" : state.language}
            truncate
          >
            {state.greeting}
          </Text>
          <Text size="xs" tone="subtle">
            {`First line, plus ${instructionLines} ${instructionLines === 1 ? "line" : "lines"} of instructions`}
          </Text>
        </ReviewRow>

        <ReviewRow
          term="Can do"
          action={
            <ChangeButton
              label="Change what it can do"
              onClick={() => onGoToStep(STEP_ABILITIES)}
            />
          }
        >
          <Text size="sm" weight="medium">
            {on.length === 0 ? "Talk" : sentenceCase(on.join(", "))}
          </Text>
          {off.length === 0 ? null : (
            <Text size="xs" tone="subtle">
              {`${sentenceCase(off.join(", "))} ${off.length === 1 ? "is" : "are"} off`}
            </Text>
          )}
        </ReviewRow>

        <ReviewRow
          term="Phone"
          action={
            <ChangeButton label="Change the phone line" onClick={() => onGoToStep(STEP_PHONE)} />
          }
        >
          {number === undefined ? (
            <Text size="sm" weight="medium">
              No number for incoming calls
            </Text>
          ) : (
            <Text mono>{formatPhoneNumber(number.e164) ?? number.e164}</Text>
          )}
          <Text size="xs" tone="subtle">
            {[number?.label ?? null, carrierName === null ? null : `on ${carrierName}`]
              .filter((part) => part !== null)
              .join(" · ")}
          </Text>
        </ReviewRow>
      </RowList>

      <Aura framed>
        <Stack gap="md" align="center" className="p-6 text-center">
          <VoiceOrb state="idle" size="md" label={`${state.name}, ready for a test call`} />
          <AgentStateIndicator state="idle" label="Ready" />
          <Stack gap="xs" align="center" className="max-w-md">
            <Heading level={2} size="md">
              Talk to it first
            </Heading>
            <Text size="sm" tone="muted">
              A call in your browser, using exactly what you set up here.
            </Text>
          </Stack>
          <Button
            variant="voice"
            startIcon={<Icon icon={Mic01Icon} />}
            loading={isCreating}
            disabled={isBlocked}
            onClick={onTestCall}
          >
            Test call
          </Button>
          <Text size="xs" tone="subtle">
            Saves the agent first, because a call runs on saved settings.
          </Text>
        </Stack>
      </Aura>
    </Stack>
  );
}
