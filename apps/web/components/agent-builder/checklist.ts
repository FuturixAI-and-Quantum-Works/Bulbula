import { findProvider, isRunnable, type ProviderKind } from "@voxai/core";
import { joinWords } from "../../lib/agent-readiness";
import type { AgentDraft } from "./draft";
import type { EditorCardId } from "./editor-places";

/**
 * What a new agent needs before it can take a call, ticked off from the draft being edited.
 *
 * Built from the draft rather than the saved settings, so it moves as the user works and
 * the first item left is always the one to do next. The rules match `agentBlockers` in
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
  /** The card where it is done, so the header can take the person there. */
  readonly card: EditorCardId;
};

type Chosen = {
  readonly kind: ProviderKind;
  readonly provider: (draft: AgentDraft) => string;
};

/** The three services of the stack, in the order a call uses them. */
const STACK: readonly Chosen[] = [
  { kind: "stt", provider: (draft) => draft.config.transcriber.provider },
  { kind: "llm", provider: (draft) => draft.config.llm.provider },
  { kind: "tts", provider: (draft) => draft.config.synthesizer.provider },
];

const CARRIER: readonly Chosen[] = [
  { kind: "telephony", provider: (draft) => draft.config.telephonyProvider },
];

/** Providers the draft names that cannot run, or have no key in this workspace. */
function missingProviders(
  draft: AgentDraft,
  connected: ReadonlySet<string>,
  chosen: readonly Chosen[],
): string[] {
  const missing = new Set<string>();
  for (const choice of chosen) {
    const { kind } = choice;
    const provider = choice.provider(draft);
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
  const missing = missingProviders(draft, connected, STACK);
  const missingCarrier = missingProviders(draft, connected, CARRIER);

  return [
    {
      id: "voice",
      label: hasVoice
        ? `Voice chosen${voiceName === undefined || voiceName === "" ? "" : `: ${voiceName}`}`
        : "Choose a voice",
      isDone: hasVoice,
      isRequired: true,
      card: "voice",
    },
    {
      id: "prompt",
      label: draft.systemPrompt.trim() === "" ? "Write the instructions" : "Instructions written",
      isDone: draft.systemPrompt.trim() !== "",
      isRequired: true,
      card: "says",
    },
    {
      id: "greeting",
      label:
        draft.config.conversation.welcomeMessage.trim() === ""
          ? "Add a first line, so callers are not met with silence"
          : "First line written",
      isDone: draft.config.conversation.welcomeMessage.trim() !== "",
      isRequired: false,
      card: "says",
    },
    {
      id: "providers",
      label:
        missing.length === 0
          ? "Speech, model and voice are connected"
          : `Connect ${joinWords(missing)}`,
      isDone: missing.length === 0,
      isRequired: true,
      card: "voice",
    },
    {
      id: "carrier",
      label:
        missingCarrier.length === 0
          ? "The carrier is connected"
          : `Connect ${joinWords(missingCarrier)}`,
      isDone: missingCarrier.length === 0,
      isRequired: true,
      card: "phone",
    },
  ];
}

/** The first required thing still undone, which the header offers to fix. */
export function nextStep(items: readonly ChecklistItem[]): ChecklistItem | undefined {
  return items.find((item) => item.isRequired && !item.isDone);
}
