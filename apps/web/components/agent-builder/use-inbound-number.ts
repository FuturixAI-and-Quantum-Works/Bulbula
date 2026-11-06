"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@voxai/ui";
import { useEditorActions } from "./editor-actions";

/**
 * The number that rings this agent, saved on change rather than with the form.
 *
 * It is not part of the versioned config: it is a binding between an agent and a phone
 * number row, and a call's pinned version says nothing about which number rang. Bundling it
 * into the form would mean a "save" that mixes an immutable snapshot with a mutable
 * pointer, and the two have different meanings when a save half-fails.
 */
export function useInboundNumber(
  agentId: string,
  initialNumberId: string | null,
): readonly [string | null, (next: string | null) => void] {
  const router = useRouter();
  const actions = useEditorActions();
  const [numberId, setNumberId] = useState(initialNumberId);

  function change(next: string | null): void {
    const previous = numberId;
    setNumberId(next);

    void actions.bindNumber(agentId, next).then((result) => {
      if (result.status === "error") {
        // Rolled back, so the select does not claim a binding the server rejected.
        setNumberId(previous);
        toast.error(result.message);
        return;
      }
      toast.success(next === null ? "Number unbound" : "Number bound to this agent");
      router.refresh();
    });
  }

  return [numberId, change];
}
