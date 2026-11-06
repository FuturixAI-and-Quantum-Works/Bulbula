"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Callout, Form, SectionCard, SplitLayout, toast } from "@voxai/ui";
import {
  createAgentFromSetup,
  type AgentSetupInput,
  type AgentSetupResult,
} from "../../app/(dashboard)/agents/setup-actions";
import {
  chooseVoice,
  createProblems,
  firstProblem,
  followConnections,
  initialCreateState,
  mapServerErrors,
  pickTemplate,
  setGreeting,
  setLanguage,
  setName,
  setPrompt,
  setStack,
  toSetupInput,
  type CreateField,
  type CreateFieldErrors,
  type CreateState,
} from "../../lib/agent-create";
import { slotStatus } from "../../lib/stack-layers";
import { StackSection } from "../stack/StackSection";
import type { ConnectActions } from "../stack/use-connect-provider";
import { VoiceSection } from "../voice-library";
import { CreateFooter } from "./CreateFooter";
import { PreviewCard } from "./PreviewCard";
import { ScriptSection } from "./ScriptSection";
import { TemplateSection } from "./TemplateSection";
import { VoicePending } from "./VoicePending";

/**
 * Creating an agent on one page: pick a starting point, name it, choose its language, speech,
 * model and voice from what the workspace has connected, hear the voices, and create it.
 *
 * Everything the agent needs to take its first call is on this page. A phone number, tools and
 * knowledge are added from the agent's own page afterwards. The rules for what follows what
 * live in `lib/agent-create.ts`; this component holds the state, asks the server, and lays
 * the cards out.
 */

export type AgentCreateActions = {
  /** Stand-in for the connect sheet's server actions. */
  connect?: ConnectActions | undefined;
  /** Stand-in for the create action. */
  create?: ((input: AgentSetupInput) => Promise<AgentSetupResult>) | undefined;
};

export type AgentCreateProps = {
  /** Provider ids the workspace has credentials for. */
  connectedProviders: readonly string[];
  /** Stand-ins for the server actions, for the dev preview. */
  actions?: AgentCreateActions | undefined;
};

const UNEXPECTED = "Something went wrong while creating the agent. Try again.";

export function AgentCreate({ connectedProviders, actions }: AgentCreateProps) {
  const router = useRouter();
  const create = actions?.create ?? createAgentFromSetup;
  const [state, setState] = useState<CreateState>(() => initialCreateState(connectedProviders));
  const [errors, setErrors] = useState<CreateFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, startCreating] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const wantsFocus = useRef(false);

  // The sheet that connects a provider refreshes the page, which hands this new connections.
  // Adjusted while rendering so the stack never paints once on the old ones.
  const connectionKey = connectedProviders.join(",");
  const [seenConnectionKey, setSeenConnectionKey] = useState(connectionKey);
  if (connectionKey !== seenConnectionKey) {
    setSeenConnectionKey(connectionKey);
    setState((current) => followConnections(current, connectedProviders));
  }

  // After a refused create or a refused submit, the first thing to fix gets the focus.
  useEffect(() => {
    if (!wantsFocus.current) return;
    wantsFocus.current = false;
    const target = formRef.current?.querySelector('[aria-invalid="true"], [role="alert"]');
    if (!(target instanceof HTMLElement)) return;
    if (target.matches("input, textarea, select")) target.focus();
    else target.scrollIntoView({ block: "center" });
  }, [errors]);

  const problems = createProblems(state, connectedProviders);
  const blocker = firstProblem(problems);
  const hasVoiceProvider = slotStatus("tts", state.stack.tts, connectedProviders) === "connected";

  function change(next: (current: CreateState) => CreateState, field?: CreateField): void {
    setState(next);
    if (field === undefined) return;
    setErrors((current) => {
      const remaining = { ...current };
      delete remaining[field];
      return remaining;
    });
  }

  function createAgent(): void {
    setFormError(null);
    setErrors({});
    startCreating(async () => {
      let result: AgentSetupResult;
      try {
        result = await create(toSetupInput(state));
      } catch {
        setFormError(UNEXPECTED);
        return;
      }
      if (result.status === "invalid") {
        const mapped = mapServerErrors(result.fieldErrors);
        wantsFocus.current = true;
        setErrors(mapped.fields);
        if (mapped.unmapped || Object.keys(mapped.fields).length === 0) {
          setFormError(result.message);
        }
        return;
      }
      if (result.status === "error") {
        setFormError(result.message);
        return;
      }
      toast.success(`${state.name.trim()} is ready`, {
        description: "Press Talk to agent to try it.",
      });
      router.push(`/agents/${result.agentId}`);
    });
  }

  function submit(): void {
    if (problems.stack !== null) return;
    if (Object.keys(problems.fields).length > 0) {
      wantsFocus.current = true;
      setErrors(problems.fields);
      setFormError(null);
      return;
    }
    createAgent();
  }

  return (
    <SplitLayout
      asideLabel="Preview"
      aside={
        <PreviewCard
          name={state.name}
          language={state.language}
          voiceName={state.voice.voiceName}
          stack={state.stack}
          blocker={blocker}
          isCreating={isCreating}
          onTestCall={createAgent}
        />
      }
    >
      <Form ref={formRef} className="gap-6" onSubmit={submit} noValidate>
        <TemplateSection
          templateId={state.templateId}
          name={state.name}
          language={state.language}
          nameError={errors.name}
          languageError={errors.language}
          onTemplate={(templateId) => change((current) => pickTemplate(current, templateId))}
          onName={(name) => change((current) => setName(current, name), "name")}
          onLanguage={(language) =>
            change((current) => setLanguage(current, language, connectedProviders), "language")
          }
        />

        <SectionCard
          id="stack"
          title="Stack"
          description="What listens, what thinks, and what speaks."
        >
          <StackSection
            value={state.stack}
            onChange={(stack) => change((current) => setStack(current, stack, connectedProviders))}
            connectedProviders={connectedProviders}
            language={state.language}
            actions={actions?.connect}
          />
        </SectionCard>

        <SectionCard
          id="voice"
          title="Voice"
          description="Press play to hear it say your first line. Try the others without leaving the page."
        >
          {hasVoiceProvider ? (
            <VoiceSection
              tts={state.stack.tts}
              connectedProviders={connectedProviders}
              language={state.language}
              greeting={state.greeting}
              value={state.voice}
              onChange={(voice) =>
                change((current) => chooseVoice(current, voice, connectedProviders), "voice")
              }
              error={errors.voice}
            />
          ) : (
            <VoicePending />
          )}
        </SectionCard>

        <ScriptSection
          templateId={state.templateId}
          language={state.language}
          greeting={state.greeting}
          prompt={state.prompt}
          greetingError={errors.greeting}
          promptError={errors.prompt}
          onGreeting={(greeting) => change((current) => setGreeting(current, greeting), "greeting")}
          onPrompt={(prompt) => change((current) => setPrompt(current, prompt), "prompt")}
        />

        {formError === null ? null : (
          <Callout tone="danger" title="Not created" live>
            {formError}
          </Callout>
        )}

        <CreateFooter blocker={problems.stack} isCreating={isCreating} />
      </Form>
    </SplitLayout>
  );
}
