"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { calendarProviders, findProvider, searchProviders } from "@voxai/core";
import { Button, Callout, Card, Icon, Row, Stack, StepIndicator, toast } from "@voxai/ui";
import { createAgentFromSetup } from "../../app/(dashboard)/agents/setup-actions";
import type { FieldErrors } from "../../lib/action-result";
import type {
  KnowledgeBaseOption,
  McpServerOption,
  PhoneNumberOption,
  ToolOption,
} from "../../lib/agent-queries";
import { chooseSetupProviders } from "../../lib/agent-setup";
import { fillBusiness, templateById, templateGreeting } from "../../lib/agent-templates";
import { AddMcpServerDialog } from "../AddMcpServerDialog";
import { ToolsTab } from "../agent-builder/ToolsTab";
import { SETUP_STEPS, type SetupState } from "./setup-state";
import { SetupPhoneStep } from "./SetupPhoneStep";
import { SetupPurposeStep } from "./SetupPurposeStep";
import { SetupVoiceStep } from "./SetupVoiceStep";

/**
 * Creating an agent in four short steps: purpose, voice and script, what it can do,
 * and its phone line.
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
    telephonyProvider: carriers[0] ?? "web",
    inboundNumberId: null,
  });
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
  /** An app connected from step three, turned on once the refreshed list has it. */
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
    const found = new Map<string, string>();
    if (index === 0 && state.name.trim() === "") found.set("name", "Give the agent a name.");
    if (index === 1) {
      if (state.voice.voiceId === "") found.set("voice", "Choose a voice.");
      if (state.greeting.trim() === "") found.set("greeting", "Write what the agent says first.");
      if (state.prompt.trim() === "") found.set("prompt", "Describe what the agent should do.");
    }
    return Object.fromEntries(found);
  }

  function goNext(): void {
    const found = stepErrors(step);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setStep((current) => Math.min(current + 1, SETUP_STEPS.length - 1));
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
        if (result.fieldErrors["name"] !== undefined) setStep(0);
        return;
      }
      if (result.status === "error") {
        setFormError(result.message);
        return;
      }
      if (result.numberWarning !== null) toast.error(result.numberWarning);
      toast.success(`${state.name} is ready`, { description: "Talk to it to try it out." });
      router.push(`/agents/${result.agentId}`);
    });
  }

  const carrier = findProvider("telephony", state.telephonyProvider);
  const isLastStep = step === SETUP_STEPS.length - 1;

  return (
    <Stack gap="lg">
      <StepIndicator
        steps={SETUP_STEPS}
        current={step}
        onSelect={setStep}
        label="Agent setup steps"
      />

      {missingLayers.length === 0 ? null : (
        <Callout tone="warning" title="Connect a provider first">
          This agent needs {missingLayers.join(" and ")}. Connect one on the Connections page, then
          come back.
        </Callout>
      )}
      {formError === null ? null : (
        <Callout tone="danger" title="Not created" live>
          {formError}
        </Callout>
      )}

      <Card padding="lg">
        {step === 0 ? (
          <SetupPurposeStep state={state} onChange={patch} nameError={errors["name"]} />
        ) : null}
        {step === 1 ? (
          <SetupVoiceStep
            state={state}
            onChange={patch}
            voiceProvider={chosen.tts?.provider ?? null}
            errors={{
              voice: errors["voice"],
              greeting: errors["greeting"],
              prompt: errors["prompt"],
            }}
          />
        ) : null}
        {step === 2 ? (
          <ToolsTab
            transfer={{
              value: state.transfer,
              onChange: (next) => patch({ transfer: next }),
              carrierSupportsTransfer:
                carrier !== undefined && "callTransfer" in carrier && carrier.callTransfer,
              carrierName: carrier?.name ?? state.telephonyProvider,
              errorFor: () => undefined,
            }}
            calendar={{
              value: state.calendar,
              onChange: (next) => patch({ calendar: next }),
              connected: calendarProviders
                .filter((provider) => connected.has(provider.id))
                .map((provider) => ({ id: provider.id, name: provider.name })),
              defaultTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              errorFor: () => undefined,
            }}
            webSearch={state.webSearch}
            onWebSearchChange={(next) => patch({ webSearch: next })}
            searchProviderName={searchProviders.find((p) => connected.has(p.id))?.name ?? null}
            mcpServers={mcpServers}
            selectedMcpServerIds={state.mcpServerIds}
            onMcpServersChange={(next) => patch({ mcpServerIds: next })}
            mcpToolChoices={state.mcpToolChoices}
            onMcpToolChoicesChange={(next) => patch({ mcpToolChoices: next })}
            connectApp={
              <AddMcpServerDialog
                redirectUri={redirectUri}
                popup
                triggerVariant="secondary"
                onConnected={setPendingApp}
              />
            }
            tools={tools}
            knowledgeBases={knowledgeBases}
            selectedToolIds={state.toolIds}
            selectedKnowledgeBaseIds={state.knowledgeBaseIds}
            onToolsChange={(next) => patch({ toolIds: next })}
            onKnowledgeBasesChange={(next) => patch({ knowledgeBaseIds: next })}
          />
        ) : null}
        {step === 3 ? (
          <SetupPhoneStep
            state={state}
            onChange={patch}
            carriers={carriers}
            numbers={numbers}
            appNames={mcpServers
              .filter((server) => state.mcpServerIds.includes(server.id))
              .map((server) => server.name)}
          />
        ) : null}
      </Card>

      <Row gap="sm" justify="between">
        {step === 0 ? (
          <span />
        ) : (
          <Button
            variant="ghost"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
            onClick={() => setStep((current) => Math.max(current - 1, 0))}
          >
            Back
          </Button>
        )}
        {isLastStep ? (
          <Button
            variant="primary"
            loading={isCreating}
            disabled={missingLayers.length > 0}
            onClick={create}
          >
            Create agent
          </Button>
        ) : (
          <Button variant="primary" endIcon={<Icon icon={ArrowRight01Icon} />} onClick={goNext}>
            Next
          </Button>
        )}
      </Row>
    </Stack>
  );
}
