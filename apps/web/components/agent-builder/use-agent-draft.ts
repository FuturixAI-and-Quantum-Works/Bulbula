"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { AgentConfig } from "@voxai/core";
import { toast } from "@voxai/ui";
import type { SaveAgentResult } from "../../app/(dashboard)/agents/actions";
import {
  changedPaths,
  interpretSaveResult,
  isDirty,
  standingErrors,
  versionAdoption,
  type AgentDraft,
  type SaveFailure,
  type SaveOutcome,
  type StandingErrors,
} from "./draft";
import { useEditorActions } from "./editor-actions";

/**
 * The draft being edited, the version it was loaded from, and what saving it does.
 *
 * `savedDraft` is replaced on a successful save rather than being re-read from the server,
 * so the dirty check has a stable baseline that does not depend on a refresh landing. A
 * refused save keeps the draft it was refused for, so each error clears as its own field is
 * edited.
 */

export type ConfigUpdate = (update: (current: AgentConfig) => AgentConfig) => void;

export type AgentDraftState = {
  readonly draft: AgentDraft;
  readonly savedDraft: AgentDraft;
  readonly isDirty: boolean;
  /** The settings that differ from the saved version, which is what the bar counts. */
  readonly changes: readonly string[];
  readonly isSaving: boolean;
  readonly standing: StandingErrors;
  readonly failure: SaveFailure | null;
  /**
   * Whether anything differs, readable from an event listener without re-binding it on
   * every keystroke. A `beforeunload` handler re-registered on each render is both wasteful
   * and a source of missed events during the swap.
   */
  readonly dirtyRef: React.RefObject<boolean>;
  readonly edit: (patch: Partial<AgentDraft>) => void;
  readonly updateConfig: ConfigUpdate;
  readonly save: () => Promise<SaveOutcome>;
  readonly discard: () => void;
};

export function useAgentDraft(props: {
  agentId: string;
  initialDraft: AgentDraft;
  /** Null while the agent has never been saved. */
  liveVersion: number | null;
}): AgentDraftState {
  const { agentId, initialDraft, liveVersion } = props;
  const router = useRouter();
  const actions = useEditorActions();

  const [savedDraft, setSavedDraft] = useState(initialDraft);
  const [draft, setDraft] = useState(initialDraft);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const dirty = isDirty(savedDraft, draft);
  const changes = useMemo(() => changedPaths(savedDraft, draft), [savedDraft, draft]);
  const standing = useMemo(() => standingErrors(failure, draft), [failure, draft]);

  /*
    Adopt the server's draft when the live version moves under a clean draft.

    A restore appends a version this component never edited, so its config only arrives
    through the refreshed props. A dirty draft is left alone: those edits were typed after
    the save that moved the version, and dropping them is the data loss the unsaved-changes
    guard exists to prevent.
  */
  const [loadedVersion, setLoadedVersion] = useState(liveVersion);
  const adoption = versionAdoption(liveVersion, loadedVersion, dirty);
  if (adoption !== "unchanged") {
    setLoadedVersion(liveVersion);
    if (adoption === "adopt") {
      setSavedDraft(initialDraft);
      setDraft(initialDraft);
    }
  }

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const edit = useCallback((patch: Partial<AgentDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  }, []);

  const updateConfig = useCallback<ConfigUpdate>((update) => {
    setDraft((current) => ({ ...current, config: update(current.config) }));
  }, []);

  async function save(): Promise<SaveOutcome> {
    setIsSaving(true);
    setFailure(null);

    let result: SaveAgentResult;
    try {
      result = await actions.save(agentId, {
        name: draft.name,
        description: draft.description.trim() === "" ? null : draft.description,
        systemPrompt: draft.systemPrompt,
        changeNote: draft.changeNote.trim() === "" ? null : draft.changeNote,
        config: draft.config,
      });
    } finally {
      setIsSaving(false);
    }

    const outcome = interpretSaveResult(result, draft);
    if (outcome.kind === "saved") {
      setDraft(outcome.nextDraft);
      setSavedDraft(outcome.nextDraft);
      toast.success(liveVersion === null ? "Agent saved" : "Changes saved", {
        description: "New calls use these settings.",
      });
      router.refresh();
    } else {
      setFailure(outcome.failure);
    }
    return outcome;
  }

  function discard(): void {
    setDraft(savedDraft);
    setFailure(null);
    toast.success("Changes discarded");
  }

  return {
    draft,
    savedDraft,
    isDirty: dirty,
    changes,
    isSaving,
    standing,
    failure,
    dirtyRef,
    edit,
    updateConfig,
    save,
    discard,
  };
}
