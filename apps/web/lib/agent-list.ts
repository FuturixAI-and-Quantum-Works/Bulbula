import { agentBlockers, type Blocker, type Connection } from "./agent-readiness";
import type { AgentListRow } from "./agent-queries";
import { absoluteTime, relativeTime } from "./format-time";
import { formatPhoneNumber } from "./format";

/**
 * The agent list's row, as the browser receives it, and the search and sort the
 * list applies to it.
 *
 * Everything time-shaped is already a string or a millisecond number. The page
 * formats on the server so the markup the browser hydrates is the markup the server
 * rendered: "3 minutes ago" computed in each place can differ by the time it takes
 * the page to arrive, which React reports as a hydration mismatch.
 */

export type AgentStatus = "draft" | "live" | "attention";

export type AgentListItem = {
  id: string;
  name: string;
  description: string | null;
  /** Null for a draft. */
  version: number | null;
  status: AgentStatus;
  /** What stops it taking a call, empty for an agent that is ready. */
  blockers: readonly Blocker[];
  /** Spaced for reading. */
  phoneNumbers: readonly string[];
  /** The stored form, for the retire confirmation and for search. */
  rawPhoneNumbers: readonly string[];
  callCount: number;
  callsLast7Days: number;
  dailyCalls: readonly number[];
  lastCall: { label: string; title: string; atMs: number } | null;
  updated: { label: string; title: string; atMs: number };
};

export function toAgentListItem(
  row: AgentListRow,
  connections: readonly Connection[],
): AgentListItem {
  const blockers = agentBlockers({
    agentId: row.id,
    saved: row.saved,
    connections,
    hasNumber: row.phoneNumbers.length > 0,
  });

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    version: row.currentVersion,
    status: row.saved === null ? "draft" : blockers.length > 0 ? "attention" : "live",
    blockers,
    phoneNumbers: row.phoneNumbers.map((number) => formatPhoneNumber(number) ?? number),
    rawPhoneNumbers: row.phoneNumbers,
    callCount: row.callCount,
    callsLast7Days: row.dailyCalls.reduce((sum, calls) => sum + calls, 0),
    dailyCalls: row.dailyCalls,
    lastCall:
      row.lastCallAt === null
        ? null
        : {
            label: relativeTime(row.lastCallAt),
            title: absoluteTime(row.lastCallAt),
            atMs: row.lastCallAt.getTime(),
          },
    updated: {
      label: relativeTime(row.updatedAt),
      title: absoluteTime(row.updatedAt),
      atMs: row.updatedAt.getTime(),
    },
  };
}

// -------------------------------------------------------------- search and sort

export const agentSorts = [
  { value: "recent", label: "Recently edited" },
  { value: "name", label: "Name, A to Z" },
  { value: "calls", label: "Most calls this week" },
  { value: "last-call", label: "Latest call" },
  { value: "attention", label: "Needs attention first" },
] as const;

export type AgentSort = (typeof agentSorts)[number]["value"];

export function isAgentSort(value: string): value is AgentSort {
  return agentSorts.some((sort) => sort.value === value);
}

/**
 * Agents whose name, description or number contains every word typed.
 *
 * Words rather than one substring so "renewal 415" finds the renewal agent bound to
 * a 415 number. Numbers match on their digits as well as on the spaced form, because
 * someone pasting `+14155550142` should find `+14 155 550 142`.
 */
export function filterAgents(
  agents: readonly AgentListItem[],
  query: string,
): readonly AgentListItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return agents;

  return agents.filter((agent) => {
    const haystack = [
      agent.name,
      agent.description ?? "",
      ...agent.phoneNumbers,
      ...agent.rawPhoneNumbers,
    ]
      .join(" ")
      .toLowerCase();
    const digits = haystack.replace(/\D/g, "");
    return words.every((word) => {
      if (haystack.includes(word)) return true;
      // A word that is itself a number, matched against the numbers with spacing removed.
      return /^\+?\d+$/.test(word) && digits.includes(word.replace(/^\+/, ""));
    });
  });
}

const byName = (a: AgentListItem, b: AgentListItem): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** A sorted copy. Ties fall back to name so the order never shuffles between renders. */
export function sortAgents(
  agents: readonly AgentListItem[],
  sort: AgentSort,
): readonly AgentListItem[] {
  switch (sort) {
    case "name":
      return agents.toSorted(byName);
    case "calls":
      return agents.toSorted((a, b) => b.callsLast7Days - a.callsLast7Days || byName(a, b));
    case "last-call":
      // An agent that has never taken a call sorts after every one that has.
      return agents.toSorted(
        (a, b) => (b.lastCall?.atMs ?? -Infinity) - (a.lastCall?.atMs ?? -Infinity) || byName(a, b),
      );
    case "attention":
      return agents.toSorted((a, b) => b.blockers.length - a.blockers.length || byName(a, b));
    case "recent":
      return agents.toSorted((a, b) => b.updated.atMs - a.updated.atMs || byName(a, b));
  }
}
