"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { findProvider, searchProviders } from "@voxai/core";
import {
  Button,
  ButtonLink,
  Callout,
  CenteredColumn,
  Heading,
  Icon,
  Row,
  Stack,
  StepIndicator,
  Text,
  toast,
} from "@voxai/ui";
import { createAgentFromSetup } from "../../app/(dashboard)/agents/setup-actions";
import type { FieldErrors } from "../../lib/action-result";
import { languageLabel } from "../../lib/agent-languages";
import type {
  KnowledgeBaseOption,
  McpServerOption,
  PhoneNumberOption,
  ToolOption,
} from "../../lib/agent-queries";
import { chooseSetupProviders } from "../../lib/agent-setup";
import { fillBusiness, templateById, templateGreeting } from "../../lib/agent-templates";
import { AddMcpServerDialog } from "../AddMcpServerDialog";
import {
  SETUP_STEPS,
  STEP_ABILITIES,
  STEP_PHONE,
  STEP_PURPOSE,
  STEP_SCRIPT,
  STEP_TEST,
  STEP_VOICE,
  type SetupState,
} from "./setup-state";
import { SetupAbilitiesStep } from "./SetupAbilitiesStep";
import { SetupPhoneStep } from "./SetupPhoneStep";
import { SetupPurposeStep } from "./SetupPurposeStep";
import { SetupScriptStep } from "./SetupScriptStep";
import { SetupTestStep } from "./SetupTestStep";
import { SetupVoiceStep } from "./SetupVoiceStep";

/**
 * Creating an agent in six short steps: purpose, voice, script, what it can do, its
 * phone line, and a last look with a test call.
 *
 * Built for someone who has never configured a voice agent. Nothing here asks for a
 * provider or a model: those are chosen from what the workspace has connected (see
 * `chooseSetupProviders`) and wait in the agent's advanced settings. Each step answers
 * one question, can be revisited from the step list, and keeps its answers when the
 * person goes back.
 *
 * The agent is created at the end, ready to take a call, and the person lands on its
 * page to talk to it.
 */

export type AgentSetupProps = {
  connectedProviders: readonly string[];
  numbers: readonly PhoneNumberOption[];
  mcpServers: readonly McpServerOption[];
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  /** For an app that needs its own registered client; see `AddMcpServerDialog`. */
  redirectUri: string;
  /** The step to open on. Only the development preview sets it. */
  initialStep?: number;
};

/** The template's greeting and instructions, unless the person has made them their own. */
function withTemplateText(state: SetupState): SetupState {
  const template = templateById(state.templateId);
  return {
    ...state,
    greeting: state.greetingEdited
      ? state.greeting
      : fillBusiness(
          templateGreeting(template, state.language, state.voice.voiceGender),
          state.business,
        ),
    prompt: state.promptEdited ? state.prompt : fillBusiness(template.prompt, state.business),
  };
}

/** The voice as the setup action takes it. Mutable so a missing gender stays absent. */
type VoiceInput = {
  voiceId: string;
  voiceName: string | null;
  voiceGender?: "female" | "male" | "neutral";
};

function voiceInput(state: SetupState): VoiceInput {
  const voice: VoiceInput = { voiceId: state.voice.voiceId, voiceName: state.voice.voiceName };
  if (state.voice.voiceGender !== undefined) voice.voiceGender = state.voice.voiceGender;
  return voice;
}

function initialState(connected: readonly string[], carriers: readonly string[]): SetupState {
  const template = templateById("support");
  return withTemplateText({
    templateId: template.id,
    name: template.defaultName,
    nameEdited: false,
    business: "",
    // Hindi first where an Indic speech provider is connected, which is how most of
    // the workspaces that have one use it.
    language: connected.includes("sarvam") ? "hi-IN" : "en-US",
    secondLanguage: null,
    greeting: "",
    greetingEdited: false,
    prompt: "",
    promptEdited: false,
    voice: { voiceId: "", voiceName: null, voiceGender: undefined },
    transfer: undefined,
    calendar: undefined,
    webSearch: false,
    mcpServerIds: [],
    mcpToolChoices: [],
    toolIds: [],
    knowledgeBaseIds: [],
    openAbilities: [],
    telephonyProvider: carriers[0] ?? "web",
    inboundNumberId: null,
  });
}

/** The step that asks about a field, so a refused save can open the step that has the error. */
function stepForField(field: string): number {
  const root = field.split(".")[0] ?? field;
  if (root === "name" || root === "language" || root === "secondLanguage") return STEP_PURPOSE;
  if (root === "voice") return STEP_VOICE;
  if (root === "greeting" || root === "prompt") return STEP_SCRIPT;
  if (root === "telephonyProvider" || root === "inboundNumberId") return STEP_PHONE;
  return STEP_ABILITIES;
}

type StepCopy = { title: string; description: string };

function stepCopy(step: number, state: SetupState): StepCopy {
  const template = templateById(state.templateId);
  switch (step) {
    case STEP_PURPOSE:
      return {
        title: "What is this agent for?",
        description: "Pick the closest fit. It writes the first line and the instructions for you.",
      };
    case STEP_VOICE:
      return {
        title: "How should it sound?",
        description: `Play a few voices for ${languageLabel(state.language)}, then choose one. You can change it later.`,
      };
    case STEP_SCRIPT:
      return {
        title: "What it says",
        description:
          template.id === "blank"
            ? "Write the first line and the instructions yourself."
            : `Written for you from the ${template.title} template. Change anything.`,
      };
    case STEP_ABILITIES:
      return {
        title: "What it can do",
        description:
          "All of this is optional, and you can change any of it later in the agent's settings.",
      };
    case STEP_PHONE:
      return {
        title: "Give it a phone line",
        description: "Optional. Choose the number callers dial to reach this agent.",
      };
    default:
      return {
        title: "Check it, then talk to it",
        description: "Look over your choices, then make a test call before you create the agent.",
      };
  }
}

export function AgentSetup({
  connectedProviders,
  numbers,
  mcpServers,
  tools,
  knowledgeBases,
  redirectUri,
  initialStep = 0,
}: AgentSetupProps) {
  const router = useRouter();
  const connected = useMemo(() => new Set(connectedProviders), [connectedProviders]);
  const carriers = useMemo(
    () => chooseSetupProviders(connectedProviders, "en-US").telephony,
    [connectedProviders],
  );
  const [state, setState] = useState(() => initialState(connectedProviders, carriers));
  const [step, setStep] = useState(initialStep);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, startCreating] = useTransition();
  /** An app connected from step four, turned on once the refreshed list has it. */
  const [pendingApp, setPendingApp] = useState<string | null>(null);

  const chosen = useMemo(
    () => chooseSetupProviders(connectedProviders, state.language),
    [connectedProviders, state.language],
  );
  const missingLayers = [
    chosen.stt === null ? "speech recognition" : null,
    chosen.llm === null ? "a language model" : null,
    chosen.tts === null ? "a voice" : null,
  ].filter((entry) => entry !== null);

  const patch = (next: Partial<SetupState>) => {
    setState((current) => {
      const merged = { ...current, ...next };
      // A new template brings its own suggestions for what the agent can do.
      if (next.templateId !== undefined && next.templateId !== current.templateId) {
        const suggestions = templateById(next.templateId).suggestions;
        merged.webSearch =
          suggestions.webSearch && searchProviders.some((p) => connected.has(p.id));
      }
      return withTemplateText(merged);
    });
    setErrors({});
  };

  useEffect(() => {
    if (pendingApp === null) return;
    const server = mcpServers.find((candidate) => candidate.name === pendingApp);
    if (server === undefined) return;
    setPendingApp(null);
    setState((current) =>
      current.mcpServerIds.includes(server.id)
        ? current
        : { ...current, mcpServerIds: [...current.mcpServerIds, server.id] },
    );
  }, [mcpServers, pendingApp]);

  /** The current step's own checks, so a missing answer is caught where it is asked. */
  function stepErrors(index: number): FieldErrors {
    const found: FieldErrors = {};
    if (index === STEP_PURPOSE && state.name.trim() === "")
      found["name"] = "Give the agent a name.";
    if (index === STEP_VOICE && state.voice.voiceId === "") found["voice"] = "Choose a voice.";
    if (index === STEP_SCRIPT) {
      if (state.greeting.trim() === "") found["greeting"] = "Write what the agent says first.";
      if (state.prompt.trim() === "") found["prompt"] = "Describe what the agent should do.";
    }
    if (index === STEP_ABILITIES) {
      if (state.transfer !== undefined && state.transfer.destination.trim() === "") {
        found["transfer.destination"] = "Enter the number to transfer to.";
      }
      if (state.calendar !== undefined && state.calendar.eventTypeId === "") {
        found["calendar.eventTypeId"] = "Choose what the agent books.";
      }
    }
    return found;
  }

  function goNext(): void {
    const found = stepErrors(step);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setStep((current) => Math.min(current + 1, STEP_TEST));
  }

  function create(): void {
    setFormError(null);
    startCreating(async () => {
      const result = await createAgentFromSetup({
        name: state.name,
        language: state.language,
        secondLanguage: state.secondLanguage,
        greeting: state.greeting,
        prompt: state.prompt,
        voice: voiceInput(state),
        transfer: state.transfer ?? null,
        calendar: state.calendar ?? null,
        webSearch: state.webSearch,
        mcpServerIds: [...state.mcpServerIds],
        mcpToolChoices: [...state.mcpToolChoices],
        toolIds: [...state.toolIds],
        knowledgeBaseIds: [...state.knowledgeBaseIds],
        telephonyProvider: state.telephonyProvider,
        inboundNumberId: state.inboundNumberId,
      });
      if (result.status === "invalid") {
        setErrors(result.fieldErrors);
        setFormError(result.message);
        const fields = Object.keys(result.fieldErrors);
        if (fields.length > 0) setStep(Math.min(...fields.map(stepForField)));
        return;
      }
      if (result.status === "error") {
        setFormError(result.message);
        return;
      }
      if (result.numberWarning !== null) toast.error(result.numberWarning);
      toast.success(`${state.name} is ready`, {
        description: "Press Start call in the Talk to agent panel to try it.",
      });
      router.push(`/agents/${result.agentId}`);
    });
  }

  const carrier = findProvider("telephony", state.telephonyProvider);
  const copy = stepCopy(step, state);
  const isLastStep = step === STEP_TEST;
  const appNames = mcpServers
    .filter((server) => state.mcpServerIds.includes(server.id))
    .map((server) => server.name);

  return (
    <Stack gap="xl">
      <Stack gap="xs">
        <Text eyebrow size="xs" tone="subtle">
          {`New agent · Step ${step + 1} of ${SETUP_STEPS.length}`}
        </Text>
        <Heading level={1} size="xl">
          {copy.title}
        </Heading>
        <Text tone="muted" size="sm">
          {copy.description}
        </Text>
      </Stack>

      <StepIndicator
        steps={SETUP_STEPS}
        current={step}
        onSelect={setStep}
        label="Agent setup steps"
      />

      <CenteredColumn gap="md">
        {missingLayers.length === 0 ? null : (
          <Callout tone="warning" title="Connect a provider first">
            This agent needs {missingLayers.join(" and ")}. Connect one on the Connections page,
            then come back.
          </Callout>
        )}
        {formError === null ? null : (
          <Callout tone="danger" title="Not created" live>
            {formError}
          </Callout>
        )}

        {step === STEP_PURPOSE ? (
          <SetupPurposeStep state={state} onChange={patch} nameError={errors["name"]} />
        ) : null}
        {step === STEP_VOICE ? (
          <SetupVoiceStep
            state={state}
            onChange={patch}
            voiceProvider={chosen.tts?.provider ?? null}
            error={errors["voice"] ?? errors["voice.voiceId"]}
          />
        ) : null}
        {step === STEP_SCRIPT ? (
          <SetupScriptStep
            state={state}
            onChange={patch}
            errors={{ greeting: errors["greeting"], prompt: errors["prompt"] }}
          />
        ) : null}
        {step === STEP_ABILITIES ? (
          <SetupAbilitiesStep
            state={state}
            onChange={patch}
            errors={errors}
            carrierSupportsTransfer={
              carrier !== undefined && "callTransfer" in carrier && carrier.callTransfer
            }
            carrierName={carrier?.name ?? state.telephonyProvider}
            connectedProviders={connected}
            mcpServers={mcpServers}
            tools={tools}
            knowledgeBases={knowledgeBases}
            connectApp={
              <AddMcpServerDialog
                redirectUri={redirectUri}
                popup
                triggerVariant="secondary"
                onConnected={setPendingApp}
              />
            }
          />
        ) : null}
        {step === STEP_PHONE ? (
          <SetupPhoneStep state={state} onChange={patch} carriers={carriers} numbers={numbers} />
        ) : null}
        {step === STEP_TEST ? (
          <SetupTestStep
            state={state}
            voiceProvider={chosen.tts?.provider ?? null}
            numbers={numbers}
            appNames={appNames}
            onGoToStep={setStep}
            onTestCall={create}
            isCreating={isCreating}
            isBlocked={missingLayers.length > 0}
          />
        ) : null}
      </CenteredColumn>

      <Row gap="sm" align="center" justify="between">
        {step === STEP_PURPOSE ? (
          <ButtonLink as={Link} href="/agents" variant="ghost" size="lg">
            Cancel
          </ButtonLink>
        ) : (
          <Button
            variant="ghost"
            size="lg"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
            onClick={() => setStep((current) => Math.max(current - 1, 0))}
          >
            Back
          </Button>
        )}
        {isLastStep ? (
          <Button
            variant="primary"
            size="lg"
            loading={isCreating}
            disabled={missingLayers.length > 0}
            onClick={create}
          >
            Create agent
          </Button>
        ) : (
          <Button
            variant="primary"
            size="lg"
            endIcon={<Icon icon={ArrowRight01Icon} />}
            onClick={goNext}
          >
            Next
          </Button>
        )}
      </Row>
    </Stack>
  );
}
