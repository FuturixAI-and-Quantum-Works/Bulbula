import { findProvider, isRunnable, type ProviderKind } from "@voxai/core";
import { joinWords } from "../../lib/agent-readiness";
import type { AgentDraft } from "./draft";

/**
 * What the Basics tab's checklist shows: the few things a new agent needs before it can
 * take a call, ticked off from the draft being edited.
 *
 * Built from the draft rather than the saved settings, so it moves as the user works and
 * the last item left is always the one to do next. The rules match `agentBlockers` in
 * `lib/agent-readiness.ts`, which the agent list uses on the saved settings, so the two
 * never disagree about what a finished agent needs.
 */

export type ChecklistItem = {
  /** Stable, for a React key and for tests. */
  readonly id: string;
  /** The thing to do, or what is done, as a short phrase. */
  readonly label: string;
  readonly isDone: boolean;
  /** False for a recommendation the agent can take calls without. */
  readonly isRequired: boolean;
  /**
   * Done on the providers page rather than in the builder. Every other item is done on
   * the Basics tab, where the checklist sits.
   */
  readonly isDoneElsewhere: boolean;
};

/** The providers a call uses, in the order it uses them. */
const CHOSEN = [
  { kind: "stt", provider: (draft) => draft.config.transcriber.provider },
  { kind: "llm", provider: (draft) => draft.config.llm.provider },
  { kind: "tts", provider: (draft) => draft.config.synthesizer.provider },
  { kind: "telephony", provider: (draft) => draft.config.telephonyProvider },
] as const satisfies readonly {
  kind: ProviderKind;
  provider: (draft: AgentDraft) => string;
}[];

/** Providers the draft names that cannot run, or have no key in this workspace. */
function missingProviders(draft: AgentDraft, connected: ReadonlySet<string>): string[] {
  const missing = new Set<string>();
  for (const chosen of CHOSEN) {
    const { kind } = chosen;
    const provider = chosen.provider(draft);
    const entry = findProvider(kind, provider);
    // The browser leg has no key, so there is nothing to connect.
    if (entry?.credentials.length === 0) continue;
    if (!isRunnable(kind, provider) || !connected.has(provider)) {
      missing.add(entry?.name ?? provider);
    }
  }
  return [...missing];
}

export function builderChecklist(
  draft: AgentDraft,
  connected: ReadonlySet<string>,
): readonly ChecklistItem[] {
  const voiceName = draft.config.synthesizer.voiceName;
  const hasVoice = draft.config.synthesizer.voiceId.trim() !== "";
  const missing = missingProviders(draft, connected);

  return [
    {
      id: "voice",
      label: hasVoice
        ? `Voice chosen${voiceName === undefined || voiceName === "" ? "" : `: ${voiceName}`}`
        : "Choose a voice",
      isDone: hasVoice,
      isRequired: true,
      isDoneElsewhere: false,
    },
    {
      id: "prompt",
      label: draft.systemPrompt.trim() === "" ? "Write the prompt" : "Prompt written",
      isDone: draft.systemPrompt.trim() !== "",
      isRequired: true,
      isDoneElsewhere: false,
    },
    {
      id: "greeting",
      label:
        draft.config.conversation.welcomeMessage.trim() === ""
          ? "Add a greeting, so callers are not met with silence"
          : "Greeting written",
      isDone: draft.config.conversation.welcomeMessage.trim() !== "",
      isRequired: false,
      isDoneElsewhere: false,
    },
    {
      id: "providers",
      label: missing.length === 0 ? "Every provider is connected" : `Connect ${joinWords(missing)}`,
      isDone: missing.length === 0,
      isRequired: true,
      isDoneElsewhere: true,
    },
  ];
}
