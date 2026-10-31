import { z } from "zod";
import { defaultAgentConfig, jsonValueSchema, type AgentConfig, type JsonValue } from "@voxai/core";
import type { FieldErrors, FormActionResult } from "../../lib/action-result";
import type { AgentDetail } from "../../lib/agent-queries";

/**
 * The shape the builder edits, and the props every tab takes.
 *
 * The draft is one object rather than a field per `useState`, for two reasons. It
 * makes "has anything changed" a single comparison against the snapshot the page
 * loaded — which is what unsaved-changes protection needs — and it makes the save
 * payload the thing being edited rather than something assembled from twenty
 * variables at submit time, where one forgotten field is a silent data loss.
 */

export type AgentDraft = {
  name: string;
  description: string;
  /**
   * Held outside `config` because it is a separate column: large, edited
   * constantly, and worth reading without pulling the config blob.
   */
  systemPrompt: string;
  /** What changed, for the version history. Cleared after each save. */
  changeNote: string;
  config: AgentConfig;
};

/**
 * The draft the builder opens with: the live version, or the defaults for an agent
 * that has never been saved.
 *
 * The defaults leave the voice id empty, so a first save fails on the Voice tab
 * until one is chosen. That is deliberate: inventing a voice would make a draft
 * callable with a voice nobody picked.
 */
export function draftFromAgent(agent: AgentDetail): AgentDraft {
  return {
    name: agent.name,
    description: agent.description ?? "",
    systemPrompt: agent.live?.systemPrompt ?? "",
    changeNote: "",
    config: agent.live?.config ?? defaultAgentConfig,
  };
}

/**
 * The props each tab receives for its own slice of the config.
 *
 * `onChange` takes a patch rather than a whole section, so a control writes the one
 * field it owns and cannot accidentally drop a sibling it never rendered. The
 * builder merges it.
 *
 * `errorFor` is bound to the section's path by the builder, so a tab asks for
 * `endpointingMs` and gets the error the server reported at
 * `config.transcriber.endpointingMs`. Without that binding every tab would have to
 * know its own prefix, and a typo in one would silently show no errors at all.
 */
export type SectionProps<TSection> = {
  value: TSection;
  onChange: (patch: Partial<TSection>) => void;
  errorFor: (field: keyof TSection & string) => string | undefined;
};

/**
 * Looks an error up by dotted path, returning undefined rather than an empty
 * string: `Field` treats any defined `error` as "this field is invalid", so an
 * empty string would paint a red border with no message.
 */
export function errorLookup(errors: FieldErrors, prefix: string) {
  return (field: string): string | undefined => errors[`${prefix}.${field}`];
}

/**
 * Whether two drafts differ.
 *
 * A structural comparison via JSON rather than a field-by-field diff. The config is
 * a nested object of primitives and arrays with no dates, functions, or undefined
 * holes that would make serialisation lossy, and a hand-written comparison would
 * need updating every time the schema grows a field — the failure mode being an
 * unsaved-changes guard that silently stops noticing one of them.
 *
 * Key order is stable because both sides are produced from the same schema shape by
 * the same code path, so a false positive would require a control to rebuild an
 * object with reordered keys, which none of them do.
 */
export function isDirty(initial: AgentDraft, current: AgentDraft): boolean {
  return JSON.stringify(initial) !== JSON.stringify(current);
}

/**
 * Every setting as a dotted path and a serialised value.
 *
 * Arrays and primitives are leaves, so a tag list that gained two tags is one change
 * rather than two, which is how the person who edited it counts. The change note is
 * left out: it describes the save, it is not a setting being saved.
 */
function settingsOf(draft: AgentDraft): Map<string, string> {
  const settings = new Map<string, string>();

  const walk = (record: JsonObject, prefix: string): void => {
    for (const [key, child] of Object.entries(record)) {
      const path = prefix === "" ? key : `${prefix}.${key}`;
      // A nested object is walked; anything else, including an array, is a leaf.
      const nested = plainObjectSchema.safeParse(child);
      if (nested.success) {
        walk(nested.data, path);
      } else {
        settings.set(path, JSON.stringify(child));
      }
    }
  };

  // Round-tripped through JSON so an optional field that is absent and one that is an
  // explicit `undefined` look the same: neither has a JSON form. The result is parsed
  // rather than trusted, since `JSON.parse` returns an untyped value.
  const serialised = plainObjectSchema.parse(
    JSON.parse(
      JSON.stringify({
        name: draft.name,
        description: draft.description,
        systemPrompt: draft.systemPrompt,
        config: draft.config,
      }),
    ),
  );
  walk(serialised, "");
  return settings;
}

type JsonObject = { readonly [key: string]: JsonValue };

/** A JSON object, as opposed to an array or a primitive. */
const plainObjectSchema = z.record(z.string(), jsonValueSchema);

/**
 * The dotted paths of the settings that differ between two drafts.
 *
 * What the save bar counts as "unsaved changes", and what each rail section uses to
 * show it holds one. A path present on one side only counts as changed, so switching
 * an optional setting on or off registers.
 */
export function changedPaths(initial: AgentDraft, current: AgentDraft): string[] {
  const before = settingsOf(initial);
  const after = settingsOf(current);
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter(
    (path) => (before.get(path) ?? "undefined") !== (after.get(path) ?? "undefined"),
  );
}

// ------------------------------------------------------------------ sections

/**
 * The builder's sections, in the order they run down the page and the rail: who the agent
 * is and what it says, how it sounds, how it behaves, what it can do and its phone line.
 *
 * The rail names nine of them. The page has a few more cards than that (the greeting sits
 * with Basics, and the three providers with Voice), so a card that has no rail item of
 * its own belongs to the one it sits under; see `SECTION_FOR_CARD`.
 */
export const SECTION_IDS = [
  "basics",
  "prompt",
  "voice",
  "transcriber",
  "model",
  "conversation",
  "tools",
  "phone",
  "history",
] as const;

export type SectionId = (typeof SECTION_IDS)[number];

/** Narrows a rail value back to a section, so no cast is needed on the way in. */
export function toSectionId(value: string): SectionId | undefined {
  return SECTION_IDS.find((id) => id === value);
}

/**
 * The rail item a card on the page belongs to, for marking the current one as the page
 * scrolls and for a link to a card that has no item of its own, such as `#greeting`.
 */
export const SECTION_FOR_CARD = {
  basics: "basics",
  greeting: "basics",
  prompt: "prompt",
  providers: "voice",
  voice: "voice",
  transcriber: "transcriber",
  model: "model",
  conversation: "conversation",
  tools: "tools",
  phone: "phone",
  history: "history",
} as const satisfies Record<string, SectionId>;

export type CardId = keyof typeof SECTION_FOR_CARD;

/** The cards in the order they run down the page. */
export const CARD_IDS = [
  "basics",
  "greeting",
  "prompt",
  "providers",
  "voice",
  "transcriber",
  "model",
  "conversation",
  "tools",
  "phone",
  "history",
] as const satisfies readonly CardId[];

/** Narrows a URL hash back to a card id, so a stale or mistyped hash is ignored. */
export function toCardId(value: string): CardId | undefined {
  return CARD_IDS.find((id) => id === value);
}

/**
 * Which section a dotted path belongs to. The first match wins, so the more specific
 * prefix is listed before the one it sits inside: the prompt suffix is stored under
 * `config.llm` and belongs on Prompt, not with the model, and the provider and model
 * choices live in the Providers card at the top of Voice.
 *
 * The voice itself is chosen under Voice, and its gender is set under Basics, where the
 * agent's identity is. The greeting is spoken in the agent's language, so it sits under
 * Basics too.
 */
export const SECTION_FOR_PREFIX = [
  { prefix: "name", section: "basics" },
  { prefix: "description", section: "basics" },
  { prefix: "systemPrompt", section: "prompt" },
  { prefix: "config.primaryLanguage", section: "basics" },
  { prefix: "config.additionalLanguages", section: "basics" },
  { prefix: "config.synthesizer.voiceId", section: "voice" },
  { prefix: "config.synthesizer.voiceName", section: "voice" },
  { prefix: "config.synthesizer.voiceGender", section: "basics" },
  { prefix: "config.conversation.welcomeMessage", section: "basics" },
  { prefix: "config.conversation.transfer", section: "phone" },
  { prefix: "config.conversation.maxDurationSec", section: "phone" },
  { prefix: "config.conversation.hangupAfterSilenceSec", section: "phone" },
  { prefix: "config.conversation.recordCalls", section: "phone" },
  { prefix: "config.conversation.dtmfEnabled", section: "phone" },
  { prefix: "config.conversation.autoReschedule", section: "phone" },
  { prefix: "config.conversation.voicemailDetection", section: "phone" },
  { prefix: "config.conversation.voicemailDetectionWindowSec", section: "phone" },
  { prefix: "config.conversation.voicemailCheckIntervalSec", section: "phone" },
  { prefix: "config.conversation.voicemailMinWords", section: "phone" },
  { prefix: "config.llm.systemPromptSuffix", section: "prompt" },
  { prefix: "config.llm.provider", section: "voice" },
  { prefix: "config.llm.model", section: "voice" },
  { prefix: "config.llm", section: "model" },
  { prefix: "config.synthesizer", section: "voice" },
  { prefix: "config.transcriber.provider", section: "voice" },
  { prefix: "config.transcriber.model", section: "voice" },
  { prefix: "config.transcriber", section: "transcriber" },
  { prefix: "config.conversation", section: "conversation" },
  { prefix: "config.toolIds", section: "tools" },
  { prefix: "config.knowledgeBaseIds", section: "tools" },
  { prefix: "config.webSearch", section: "tools" },
  { prefix: "config.mcpServerIds", section: "tools" },
  { prefix: "config.mcpToolChoices", section: "tools" },
  { prefix: "config.calendar", section: "tools" },
  { prefix: "config.telephonyProvider", section: "phone" },
  { prefix: "config.guardrails", section: "phone" },
] as const satisfies readonly { prefix: string; section: SectionId }[];

/**
 * Whether a path is one of the settings hidden until advanced settings are on, so a
 * refused save on one of them can turn them on and show it. Voicemail is advanced too: it
 * only matters to outbound campaigns.
 */
export function isAdvancedPath(path: string): boolean {
  // The provider and model of each service are in the Providers card, which is always
  // shown. Only the tuning under them is hidden.
  const isProviderChoice = /^config\.(llm|transcriber|synthesizer)\.(provider|model)$/.test(path);
  return (
    (path.startsWith("config.llm") &&
      !path.startsWith("config.llm.systemPromptSuffix") &&
      !isProviderChoice) ||
    (path.startsWith("config.transcriber") && !isProviderChoice) ||
    (path.startsWith("config.conversation.") &&
      !path.startsWith("config.conversation.welcomeMessage") &&
      !path.startsWith("config.conversation.transfer") &&
      !path.startsWith("config.conversation.recordCalls"))
  );
}

export function sectionForPath(path: string): SectionId | undefined {
  return SECTION_FOR_PREFIX.find(
    (entry) => path === entry.prefix || path.startsWith(`${entry.prefix}.`),
  )?.section;
}

/** Counts paths per section. */
export function countBySection(paths: Iterable<string>): Map<SectionId, number> {
  const counts = new Map<SectionId, number>();
  for (const path of paths) {
    const section = sectionForPath(path);
    if (section !== undefined) {
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
  }
  return counts;
}

// --------------------------------------------------------------------- cards

/** The cards in page order, with the name each goes by in the save bar and the error list. */
export const CARD_LABELS = {
  basics: "Basics",
  greeting: "Greeting",
  prompt: "Prompt",
  providers: "Providers",
  voice: "Voice",
  transcriber: "Transcriber",
  model: "Model",
  conversation: "Conversation",
  tools: "Tools and apps",
  phone: "Phone",
  history: "History",
} as const satisfies Record<CardId, string>;

/**
 * The card a path is edited in. More exact than `sectionForPath`, which answers for the
 * rail: the greeting and the three providers have a card each but share a rail item with
 * the card above them.
 */
export function cardForPath(path: string): CardId | undefined {
  if (path === "config.conversation.welcomeMessage") return "greeting";
  if (/^config\.(llm|transcriber|synthesizer)\.(provider|model)$/.test(path)) return "providers";
  return sectionForPath(path);
}

/** The cards that hold at least one of these paths, in the order they run down the page. */
export function cardsForPaths(paths: Iterable<string>): CardId[] {
  const found = new Set<CardId>();
  for (const path of paths) {
    const card = cardForPath(path);
    if (card !== undefined) found.add(card);
  }
  return CARD_IDS.filter((card) => found.has(card));
}

/** Names a few fields that the generic spelling of their key would get wrong. */
const FIELD_LABELS = new Map<string, string>([
  ["systemPrompt", "System prompt"],
  ["config.primaryLanguage", "Language"],
  ["config.additionalLanguages", "Other languages"],
  ["config.synthesizer.voiceId", "Voice"],
  ["config.mcpServerIds", "Apps"],
  ["config.toolIds", "Tools"],
  ["config.knowledgeBaseIds", "Knowledge bases"],
  ["config.llm.systemPromptSuffix", "Prompt suffix"],
  ["config.conversation.transfer.destination", "Transfer number"],
  ["config.calendar.eventTypeId", "Event type"],
]);

/**
 * A path as a field name for the error list: "Transfer number", not
 * `config.conversation.transfer.destination`.
 */
export function fieldLabel(path: string): string {
  const known = FIELD_LABELS.get(path);
  if (known !== undefined) return known;
  const key = path.split(".").pop() ?? path;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// -------------------------------------------------------------------- saving

const NO_ERRORS: FieldErrors = {};

/** A failed save, with the draft it failed for, so edits can clear their own errors. */
export type SaveFailure = {
  readonly draft: AgentDraft;
  readonly message: string;
  readonly fieldErrors: FieldErrors;
};

export type StandingErrors = {
  readonly fieldErrors: FieldErrors;
  readonly message: string | null;
};

/**
 * The errors still standing: those from the last refused save whose field has not
 * been edited since. A fixed field stops being red the moment it is touched, rather
 * than staying red until a second save proves what the user already knows.
 */
export function standingErrors(failure: SaveFailure | null, draft: AgentDraft): StandingErrors {
  if (failure === null) {
    return { fieldErrors: NO_ERRORS, message: null };
  }
  const edited = new Set(changedPaths(failure.draft, draft));
  const fieldErrors: FieldErrors = Object.fromEntries(
    Object.entries(failure.fieldErrors).filter(([path]) => !edited.has(path)),
  );
  const count = Object.keys(fieldErrors).length;

  // A refusal with no field errors is the server's own message, such as a lost
  // connection. It stands until the next edit.
  if (Object.keys(failure.fieldErrors).length === 0) {
    return { fieldErrors, message: edited.size === 0 ? failure.message : null };
  }
  if (count === 0) {
    return { fieldErrors, message: null };
  }
  // One error is stated outright, since "one field needs attention" makes the user go
  // and find which; several are counted.
  const [onlyMessage] = Object.values(fieldErrors);
  return {
    fieldErrors,
    message:
      count === 1 && onlyMessage !== undefined
        ? onlyMessage
        : `${count} fields need attention before this can be saved.`,
  };
}

/** What the builder does with a save's result. */
export type SaveOutcome =
  /** Refused with field errors; `section` holds the first of them, when it maps to one. */
  | {
      readonly kind: "invalid";
      readonly failure: SaveFailure;
      readonly section: SectionId | undefined;
    }
  /** Refused with only a message, such as an archived agent. */
  | { readonly kind: "error"; readonly failure: SaveFailure }
  /** Saved; `nextDraft` is both the new baseline and the draft to keep editing. */
  | { readonly kind: "saved"; readonly version: number; readonly nextDraft: AgentDraft };

export function interpretSaveResult(
  result: FormActionResult<{ status: "saved"; version: number }>,
  draft: AgentDraft,
): SaveOutcome {
  if (result.status === "invalid") {
    /*
      Move to the section holding the first error.

      A user who presses Save and sees a message about a field in a section they are
      not looking at has to hunt for it. The marks on the rail say where the rest
      are.
    */
    const firstPath = Object.keys(result.fieldErrors)[0];
    return {
      kind: "invalid",
      failure: { draft, message: result.message, fieldErrors: result.fieldErrors },
      section: firstPath === undefined ? undefined : sectionForPath(firstPath),
    };
  }

  if (result.status === "error") {
    return { kind: "error", failure: { draft, message: result.message, fieldErrors: {} } };
  }

  // The change note is per-save, so it clears rather than persisting into the next
  // version's note.
  return { kind: "saved", version: result.version, nextDraft: { ...draft, changeNote: "" } };
}

/**
 * Whether to adopt the server's draft when the live version moves.
 *
 * `unchanged`: the version has not moved. `track`: it moved under a dirty draft, so only
 * the loaded version is updated and the edits are kept — they were typed after the save
 * that moved it, and dropping them is the data loss the unsaved-changes guard exists to
 * prevent. `adopt`: it moved under a clean draft, such as after a restore, whose config
 * only arrives through the refreshed props.
 */
export function versionAdoption(
  liveVersion: number | null,
  loadedVersion: number | null,
  isDraftDirty: boolean,
): "unchanged" | "track" | "adopt" {
  if (liveVersion === loadedVersion) return "unchanged";
  return isDraftDirty ? "track" : "adopt";
}
