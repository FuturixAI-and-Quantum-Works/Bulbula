import type { ChecklistItem } from "./checklist";

/**
 * What the editor's header says: whether the agent is working, what it picks up calls on,
 * and where the draft stands against the saved version.
 *
 * Pure, so the wording for each situation is tested rather than read off a screenshot. The
 * readiness verdict is the same one the agent list shows, so the two never disagree.
 */

export type HeaderTone = "live" | "warning" | "neutral";

export type HeaderBadge = { readonly tone: HeaderTone; readonly label: string };

export type SaveState = {
  readonly tone: "success" | "warning" | "danger" | "neutral";
  readonly label: string;
};

export function readinessBadge(
  liveVersion: number | null,
  blocker: ChecklistItem | undefined,
): HeaderBadge {
  if (liveVersion === null) return { tone: "neutral", label: "Draft" };
  if (blocker !== undefined) return { tone: "warning", label: "Not ready" };
  return { tone: "live", label: "Live" };
}

export function saveState(input: {
  liveVersion: number | null;
  changeCount: number;
  hasRefusal: boolean;
}): SaveState {
  const { liveVersion, changeCount, hasRefusal } = input;
  if (hasRefusal) return { tone: "danger", label: "Not saved" };
  if (changeCount > 0) {
    return {
      tone: "warning",
      label: changeCount === 1 ? "1 unsaved change" : `${changeCount} unsaved changes`,
    };
  }
  if (liveVersion === null) return { tone: "neutral", label: "Not saved yet" };
  return { tone: "success", label: "All changes saved" };
}

/** Where the agent picks up, in a phrase: its number and carrier, either of which may be absent. */
export function pickupLine(number: string | null, carrier: string | null): string | null {
  if (number === null && carrier === null) return null;
  const through = carrier === null ? "" : ` on ${carrier}`;
  return number === null ? `Places calls${through}` : `Answers ${number}${through}`;
}
