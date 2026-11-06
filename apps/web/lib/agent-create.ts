import type { AgentSetupInput } from "../app/(dashboard)/agents/setup-actions";
import type { FieldErrors } from "./action-result";
import type { SetupVoice } from "./agent-setup";
import { templateById, templateGreeting, type AgentTemplateId } from "./agent-templates";
import {
  isSameStack,
  slotStatus,
  STACK_KINDS,
  unservedLayers,
  type StackKind,
} from "./stack-layers";
import { suggestedStacks, type StackSlots } from "./stack-presets";

/**
 * What the create page holds while someone fills it in, and every rule that moves it.
 *
 * Three things follow something else until the person takes them over, and after that
 * nothing overwrites them. The name, greeting and instructions follow the template (and the
 * greeting also the language and the voice's gender). The stack follows the best suggestion
 * for the connected providers and the language. `nameEdited`, `greetingEdited`,
 * `promptEdited` and `stackTouched` are those lines.
 *
 * Every function here returns a new state and touches nothing else, so the rules are tested
 * without a browser.
 */

export type VoiceGender = NonNullable<SetupVoice["voiceGender"]>;

export type CreateVoice = {
  readonly voiceId: string;
  readonly voiceName: string | undefined;
  readonly voiceGender: VoiceGender | undefined;
};

export type CreateState = {
  readonly templateId: AgentTemplateId;
  readonly name: string;
  readonly nameEdited: boolean;
  readonly language: string;
  readonly greeting: string;
  readonly greetingEdited: boolean;
  readonly prompt: string;
  readonly promptEdited: boolean;
  readonly stack: StackSlots;
  /** Whether the person chose something in the stack, so it stops following suggestions. */
  readonly stackTouched: boolean;
  readonly voice: CreateVoice;
};

/** What choosing a voice hands back: the voice, and the provider and model that speak it. */
export type ChosenVoice = CreateVoice & {
  readonly provider: string;
  readonly model: string;
};

const NO_VOICE: CreateVoice = { voiceId: "", voiceName: undefined, voiceGender: undefined };
const NOT_CHOSEN = { provider: "", model: "" } as const;
const NO_STACK: StackSlots = { stt: NOT_CHOSEN, llm: NOT_CHOSEN, tts: NOT_CHOSEN };

/** The template's greeting and instructions, unless the person has made them their own. */
function withTemplateText(state: CreateState): CreateState {
  const template = templateById(state.templateId);
  return {
    ...state,
    greeting: state.greetingEdited
      ? state.greeting
      : templateGreeting(template, state.language, state.voice.voiceGender),
    prompt: state.promptEdited ? state.prompt : template.prompt,
  };
}

/**
 * Hindi first where an Indic speech provider is connected, which is how most of the
 * workspaces that have one use it.
 */
export function initialCreateState(connectedProviders: readonly string[]): CreateState {
  const language = connectedProviders.includes("sarvam") ? "hi-IN" : "en-US";
  const template = templateById("support");
  const best = suggestedStacks(connectedProviders, language)[0];
  return withTemplateText({
    templateId: template.id,
    name: template.defaultName,
    nameEdited: false,
    language,
    greeting: "",
    greetingEdited: false,
    prompt: "",
    promptEdited: false,
    stack: best?.slots ?? NO_STACK,
    stackTouched: false,
    voice: NO_VOICE,
  });
}

/** Whether all three layers sit on a provider that is connected and can take a call. */
export function isRunnableStack(stack: StackSlots, connectedProviders: readonly string[]): boolean {
  return STACK_KINDS.every(
    (kind) => slotStatus(kind, stack[kind], connectedProviders) === "connected",
  );
}

/**
 * Swaps the stack and, because a voice id means nothing to another provider, clears the
 * voice when the speaking provider changes. A change of model alone keeps the voice.
 */
function replaceStack(state: CreateState, stack: StackSlots): CreateState {
  if (isSameStack(state.stack, stack)) return state;
  const keepsVoice = stack.tts.provider === state.stack.tts.provider;
  return withTemplateText({ ...state, stack, voice: keepsVoice ? state.voice : NO_VOICE });
}

function followSuggestion(state: CreateState, connectedProviders: readonly string[]): CreateState {
  if (state.stackTouched) return state;
  const best = suggestedStacks(connectedProviders, state.language)[0];
  return best === undefined ? state : replaceStack(state, best.slots);
}

export function pickTemplate(state: CreateState, templateId: AgentTemplateId): CreateState {
  if (templateId === state.templateId) return state;
  return withTemplateText({
    ...state,
    templateId,
    name: state.nameEdited ? state.name : templateById(templateId).defaultName,
  });
}

export function setName(state: CreateState, name: string): CreateState {
  return { ...state, name, nameEdited: true };
}

export function setGreeting(state: CreateState, greeting: string): CreateState {
  return { ...state, greeting, greetingEdited: true };
}

export function setPrompt(state: CreateState, prompt: string): CreateState {
  return { ...state, prompt, promptEdited: true };
}

export function setLanguage(
  state: CreateState,
  language: string,
  connectedProviders: readonly string[],
): CreateState {
  if (language === state.language) return state;
  return withTemplateText(followSuggestion({ ...state, language }, connectedProviders));
}

/**
 * A stack the person chose. Filling in a stack that could not run yet, which is what the
 * first connected provider does, is not a choice and leaves the stack following suggestions.
 */
export function setStack(
  state: CreateState,
  stack: StackSlots,
  connectedProviders: readonly string[],
): CreateState {
  if (isSameStack(state.stack, stack)) return state;
  const isChoice = isRunnableStack(state.stack, connectedProviders);
  return replaceStack({ ...state, stackTouched: state.stackTouched || isChoice }, stack);
}

/**
 * A voice chosen from the voice card or the library. A voice from another provider moves
 * the Speaks slot to that provider, which counts as the person choosing the stack.
 */
export function chooseVoice(
  state: CreateState,
  chosen: ChosenVoice,
  connectedProviders: readonly string[],
): CreateState {
  const tts = { provider: chosen.provider, model: chosen.model };
  const isSameSlot =
    tts.provider === state.stack.tts.provider && tts.model === state.stack.tts.model;
  const isChoice = !isSameSlot && isRunnableStack(state.stack, connectedProviders);
  return withTemplateText({
    ...state,
    stack: isSameSlot ? state.stack : { ...state.stack, tts },
    stackTouched: state.stackTouched || isChoice,
    voice: {
      voiceId: chosen.voiceId,
      voiceName: chosen.voiceName,
      voiceGender: chosen.voiceGender,
    },
  });
}

/** The connected providers changed, after a key was saved: an untouched stack re-picks. */
export function followConnections(
  state: CreateState,
  connectedProviders: readonly string[],
): CreateState {
  return withTemplateText(followSuggestion(state, connectedProviders));
}

export type CreateField = "name" | "language" | "greeting" | "prompt" | "voice";

export type CreateFieldErrors = Partial<Record<CreateField, string>>;

export type CreateProblems = {
  readonly fields: CreateFieldErrors;
  /** Why the stack cannot take a call, or null when it can. */
  readonly stack: string | null;
};

const FIELD_ORDER = [
  "name",
  "voice",
  "greeting",
  "prompt",
] as const satisfies readonly CreateField[];

const LAYER_PHRASES = {
  stt: "speech to text",
  llm: "a language model",
  tts: "text to speech",
} as const satisfies Record<StackKind, string>;

function joinWords(words: readonly string[]): string {
  const last = words.at(-1);
  if (last === undefined || words.length === 1) return last ?? "";
  return `${words.slice(0, -1).join(", ")} and ${last}`;
}

function stackBlocker(stack: StackSlots, connectedProviders: readonly string[]): string | null {
  const notReady = STACK_KINDS.filter(
    (kind) => slotStatus(kind, stack[kind], connectedProviders) !== "connected",
  );
  if (notReady.length === 0) return null;
  const unserved = unservedLayers(connectedProviders);
  if (unserved.length === STACK_KINDS.length) return "Connect a provider to create the agent.";
  const names = (kinds: readonly StackKind[]) =>
    joinWords(kinds.map((kind) => LAYER_PHRASES[kind]));
  const toConnect = notReady.filter((kind) => unserved.includes(kind));
  return toConnect.length > 0
    ? `Connect a provider for ${names(toConnect)}.`
    : `Choose a connected provider for ${names(notReady)}.`;
}

/** What is missing before an agent can be created. Checked before the server is asked. */
export function createProblems(
  state: CreateState,
  connectedProviders: readonly string[],
): CreateProblems {
  const fields: CreateFieldErrors = {};
  if (state.name.trim() === "") fields.name = "Give the agent a name.";
  if (state.voice.voiceId === "") fields.voice = "Choose a voice.";
  if (state.greeting.trim() === "") fields.greeting = "Write what the agent says first.";
  if (state.prompt.trim() === "") fields.prompt = "Describe what the agent should do.";
  return { fields, stack: stackBlocker(state.stack, connectedProviders) };
}

/** The first thing to fix, in the order the page asks, as one plain sentence. */
export function firstProblem(problems: CreateProblems): string | null {
  if (problems.stack !== null) return problems.stack;
  for (const field of FIELD_ORDER) {
    const message = problems.fields[field];
    if (message !== undefined) return message;
  }
  return null;
}

function fieldForServerPath(path: string): CreateField | undefined {
  switch (path.split(".")[0]) {
    case "name":
      return "name";
    case "language":
    case "primaryLanguage":
      return "language";
    case "greeting":
      return "greeting";
    case "prompt":
      return "prompt";
    case "voice":
    case "synthesizer":
      return "voice";
    default:
      return undefined;
  }
}

export type MappedServerErrors = {
  readonly fields: CreateFieldErrors;
  /** True when an error belongs to something the page has no field for, such as a provider. */
  readonly unmapped: boolean;
};

/**
 * The server's errors, keyed by the dotted path of what it checked, put onto the fields the
 * page shows. The first error for a field wins.
 */
export function mapServerErrors(serverErrors: FieldErrors): MappedServerErrors {
  const fields: CreateFieldErrors = {};
  let unmapped = false;
  for (const [path, message] of Object.entries(serverErrors)) {
    const field = fieldForServerPath(path);
    if (field === undefined) unmapped = true;
    else if (fields[field] === undefined) fields[field] = message;
  }
  return { fields, unmapped };
}

type VoiceInput = AgentSetupInput["voice"];

/** The state as the create action takes it. A voice with no stored gender sends none. */
export function toSetupInput(state: CreateState): AgentSetupInput {
  const { voiceId, voiceName, voiceGender } = state.voice;
  const voice: VoiceInput = { voiceId, voiceName: voiceName ?? null };
  if (voiceGender !== undefined) voice.voiceGender = voiceGender;
  return {
    name: state.name,
    language: state.language,
    greeting: state.greeting,
    prompt: state.prompt,
    voice,
    stack: state.stack,
  };
}
