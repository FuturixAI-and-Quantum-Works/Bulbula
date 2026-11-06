import { z } from "zod";
import { defaultAgentConfig, jsonValueSchema, type AgentConfig, type JsonValue } from "@voxai/core";
import type { FieldErrors, FormActionResult } from "../../lib/action-result";
import { findSetting } from "../../lib/advanced-settings";
import type { AgentDetail } from "../../lib/agent-queries";

/**
 * The shape the editor edits, and the decisions about it that do not need a screen.
 *
 * The draft is one object rather than a field per `useState`, for two reasons. It
 * makes "has anything changed" a single comparison against the snapshot the page
 * loaded, which is what unsaved-changes protection needs, and it makes the save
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
 * The draft the editor opens with: the live version, or the defaults for an agent
 * that has never been saved.
 *
 * The defaults leave the voice id empty, so a first save fails on the voice until one is
 * chosen. That is deliberate: inventing a voice would make a draft callable with a voice
 * nobody picked.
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
 * Whether two drafts differ.
 *
 * A structural comparison via JSON rather than a field-by-field diff. The config is
 * a nested object of primitives and arrays with no dates, functions, or undefined
 * holes that would make serialisation lossy, and a hand-written comparison would
 * need updating every time the schema grows a field, the failure mode being an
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
 * What the save bar counts as "unsaved changes", and what each card uses to show it holds
 * one. A path present on one side only counts as changed, so switching an optional setting
 * on or off registers.
 */
export function changedPaths(initial: AgentDraft, current: AgentDraft): string[] {
  const before = settingsOf(initial);
  const after = settingsOf(current);
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter(
    (path) => (before.get(path) ?? "undefined") !== (after.get(path) ?? "undefined"),
  );
}

// -------------------------------------------------------------------- labels

/** Names a few fields that the generic spelling of their key would get wrong. */
const FIELD_LABELS = new Map<string, string>([
  ["systemPrompt", "Instructions"],
  ["config.conversation.welcomeMessage", "First line"],
  ["config.primaryLanguage", "Language"],
  ["config.additionalLanguages", "Other languages"],
  ["config.synthesizer.voiceId", "Voice"],
  ["config.mcpServerIds", "Apps"],
  ["config.toolIds", "Custom tools"],
  ["config.knowledgeBaseIds", "Knowledge"],
  ["config.conversation.transfer.destination", "Transfer number"],
  ["config.calendar.eventTypeId", "Appointment type"],
]);

/**
 * A path as a field name for the error list: "Transfer number", not
 * `config.conversation.transfer.destination`. An advanced setting goes by the name the
 * sheet shows it under.
 */
export function fieldLabel(path: string): string {
  const known = FIELD_LABELS.get(path) ?? findSetting(path)?.label;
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

/** What the editor does with a save's result. */
export type SaveOutcome =
  /** Refused with field errors. */
  | { readonly kind: "invalid"; readonly failure: SaveFailure }
  /** Refused with only a message, such as an archived agent. */
  | { readonly kind: "error"; readonly failure: SaveFailure }
  /** Saved; `nextDraft` is both the new baseline and the draft to keep editing. */
  | { readonly kind: "saved"; readonly version: number; readonly nextDraft: AgentDraft };

export function interpretSaveResult(
  result: FormActionResult<{ status: "saved"; version: number }>,
  draft: AgentDraft,
): SaveOutcome {
  if (result.status === "invalid") {
    return {
      kind: "invalid",
      failure: { draft, message: result.message, fieldErrors: result.fieldErrors },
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
 * the loaded version is updated and the edits are kept, since they were typed after the save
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
