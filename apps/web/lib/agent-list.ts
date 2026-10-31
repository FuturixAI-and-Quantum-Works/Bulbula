import { findProvider, type AgentConfig } from "@voxai/core";
import { agentBlockers, joinWords, type Blocker, type Connection } from "./agent-readiness";
import { languageLabel } from "./agent-languages";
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
  minutesLast7Days: number;
  /** Ringing or connected right now. */
  isOnCall: boolean;
  /** The saved primary language's tag, which the language filter matches. Null for a draft. */
  languageTag: string | null;
  /** "Hindi, also English", for the language column. Null for a draft. */
  language: string | null;
  /** "Ananya · Sarvam", for the voice under the language. Null for a draft. */
  voice: string | null;
  lastCall: { label: string; title: string; atMs: number } | null;
  updated: { label: string; title: string; atMs: number };
};

function languageSummary(config: AgentConfig): string {
  const own = languageLabel(config.primaryLanguage);
  const others = config.additionalLanguages
    .filter((tag) => tag !== config.primaryLanguage)
    .map(languageLabel);
  return others.length === 0 ? own : `${own}, also ${joinWords(others)}`;
}

function voiceSummary(config: AgentConfig): string {
  const { provider, voiceName } = config.synthesizer;
  const providerName = findProvider("tts", provider)?.name ?? provider;
  // The voice's id is a provider's opaque string, never something to read in a row, so a
  // voice saved without a name shows the provider alone.
  return voiceName === undefined || voiceName === ""
    ? providerName
    : `${voiceName} · ${providerName}`;
}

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
    minutesLast7Days: row.minutesLast7Days,
    isOnCall: row.isOnCall,
    languageTag: row.saved === null ? null : row.saved.config.primaryLanguage,
    language: row.saved === null ? null : languageSummary(row.saved.config),
    voice: row.saved === null ? null : voiceSummary(row.saved.config),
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

// ---------------------------------------------------------------- status filter

export type AgentStatusFilter = "all" | AgentStatus;

export function filterByStatus(
  agents: readonly AgentListItem[],
  status: AgentStatusFilter,
): readonly AgentListItem[] {
  return status === "all" ? agents : agents.filter((agent) => agent.status === status);
}

// -------------------------------------------------------------- language filter

/** The value of the language select's first option, which keeps every agent. */
export const ALL_LANGUAGES = "all";

export type AgentLanguageOption = { tag: string; label: string };

/**
 * The languages the agents speak, one entry each, by name. A draft has no saved
 * language, so it adds none and the language filter hides it.
 */
export function agentLanguages(agents: readonly AgentListItem[]): readonly AgentLanguageOption[] {
  const tags = new Set<string>();
  for (const agent of agents) {
    if (agent.languageTag !== null) tags.add(agent.languageTag);
  }
  return [...tags]
    .map((tag) => ({ tag, label: languageLabel(tag) }))
    .toSorted((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
}

export function filterByLanguage(
  agents: readonly AgentListItem[],
  tag: string,
): readonly AgentListItem[] {
  return tag === ALL_LANGUAGES ? agents : agents.filter((agent) => agent.languageTag === tag);
}

// ---------------------------------------------------------------------- summary

export type AgentSummary = {
  total: number;
  live: number;
  attention: number;
  draft: number;
  calls: number;
  minutes: number;
};

export function summarizeAgents(agents: readonly AgentListItem[]): AgentSummary {
  const summary: AgentSummary = {
    total: agents.length,
    live: 0,
    attention: 0,
    draft: 0,
    calls: 0,
    minutes: 0,
  };
  for (const agent of agents) {
    summary[agent.status] += 1;
    summary.calls += agent.callsLast7Days;
    summary.minutes += agent.minutesLast7Days;
  }
  return summary;
}

const plural = (count: number, one: string, many: string): string =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/**
 * "8 agents · 5 live · 2 need attention · 1 draft · 1,078 calls and 3,040 minutes this
 * week". A state nobody is in is left out, so the line never says "0 drafts".
 */
export function summaryLine(summary: AgentSummary): string {
  const parts = [plural(summary.total, "agent", "agents")];
  if (summary.live > 0) parts.push(`${summary.live} live`);
  if (summary.attention > 0) {
    parts.push(`${summary.attention} ${summary.attention === 1 ? "needs" : "need"} attention`);
  }
  if (summary.draft > 0) parts.push(plural(summary.draft, "draft", "drafts"));
  if (summary.calls > 0) {
    parts.push(
      `${plural(summary.calls, "call", "calls")} and ${plural(summary.minutes, "minute", "minutes")} this week`,
    );
  }
  return parts.join(" · ");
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
