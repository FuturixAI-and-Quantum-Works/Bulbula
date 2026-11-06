"use client";

import { createContext, use } from "react";
import {
  archiveAgent,
  duplicateAgent,
  revertAgentToVersion,
  saveAgent,
  setInboundNumber,
} from "../../app/(dashboard)/agents/actions";
import type { ConnectActions } from "../stack/use-connect-provider";

/**
 * The server actions the editor calls: save, restore, bind a number, duplicate and retire.
 *
 * Behind a context rather than imported where they are used, so the development preview can
 * hand the editor stand-ins. The real actions refuse without a session, and an editor that
 * cannot save shows nothing worth reviewing. The route never provides one, so it always
 * runs on the real actions.
 */

export type EditorActions = {
  readonly save: typeof saveAgent;
  readonly revert: typeof revertAgentToVersion;
  readonly bindNumber: typeof setInboundNumber;
  readonly duplicate: typeof duplicateAgent;
  readonly archive: typeof archiveAgent;
  /** The connect-a-provider sheet's own actions. Undefined runs the real ones. */
  readonly connect: ConnectActions | undefined;
};

export const serverEditorActions: EditorActions = {
  save: saveAgent,
  revert: revertAgentToVersion,
  bindNumber: setInboundNumber,
  duplicate: duplicateAgent,
  archive: archiveAgent,
  connect: undefined,
};

const EditorActionsContext = createContext<EditorActions>(serverEditorActions);

export const EditorActionsProvider = EditorActionsContext.Provider;

export function useEditorActions(): EditorActions {
  return use(EditorActionsContext);
}
