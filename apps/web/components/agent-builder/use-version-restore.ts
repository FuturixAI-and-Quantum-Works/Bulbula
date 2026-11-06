"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@voxai/ui";
import { useEditorActions } from "./editor-actions";

/**
 * Restoring an earlier version, from the action through the refresh that delivers its config.
 *
 * `isRestoring` stays true for that whole span, and the editor is read-only while it is. An
 * edit typed before the refreshed props land would be measured against the pre-restore
 * snapshot, and the next save would silently overwrite the version just restored.
 */
export type VersionRestore = {
  readonly isRestoring: boolean;
  /** Which row's Restore was pressed, so only that one shows a spinner. */
  readonly restoringVersion: number | null;
  readonly restore: (version: number) => void;
};

export function useVersionRestore(agentId: string): VersionRestore {
  const router = useRouter();
  const actions = useEditorActions();
  const [isRestoring, startRestore] = useTransition();
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);

  function restore(version: number): void {
    setRestoringVersion(version);
    startRestore(async () => {
      try {
        const result = await actions.revert(agentId, version);
        if (result.status !== "saved") {
          toast.error(result.message);
          return;
        }
        toast.success("Earlier settings restored", {
          description: "New calls use them. What was current is kept in the history.",
        });
        router.refresh();
      } finally {
        setRestoringVersion(null);
      }
    });
  }

  return { isRestoring, restoringVersion, restore };
}
