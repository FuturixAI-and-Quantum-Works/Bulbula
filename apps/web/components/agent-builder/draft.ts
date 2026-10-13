import { defaultAgentConfig, type AgentConfig } from "@voxai/core";
import type { FieldErrors } from "../../app/(dashboard)/agents/actions";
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
