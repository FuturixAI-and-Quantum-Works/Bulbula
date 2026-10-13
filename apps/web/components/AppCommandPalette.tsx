"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Call02Icon,
  Megaphone01Icon,
  PlusSignIcon,
  Robot01Icon,
  TelephoneIcon,
} from "@hugeicons/core-free-icons";
import { CommandPalette, Icon, type CommandGroup, type CommandItem } from "@voxai/ui";
import { formatPhoneNumber } from "../lib/format";
import { relativeTime } from "../lib/format-time";
import { searchResultsSchema, type SearchResults } from "../lib/shell-search-schema";
import { CreateAgentDialog } from "./CreateAgentDialog";
import { ALL_NAV_ENTRIES } from "./navigation";

/**
 * The dashboard's command palette: jump to a record, jump to a page, or start
 * something.
 *
 * Opened by the shell, which owns the Cmd-K listener and the header button. This
 * component owns what the palette contains, and is the one place that knows what an
 * agent, a call or a number is.
 *
 * Records come from `/api/shell/search`, debounced and cancellable so a fast typist
 * does not queue a request per keystroke and an old answer cannot overwrite a newer
 * one. Pages and create actions are matched here, in memory, because they are a
 * fixed short list and need no round trip.
 *
 * With nothing typed it shows pages and create actions, which is what someone
 * opening a launcher without a destination in mind wants.
 */

export type AppCommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** How long to wait after the last keystroke before searching. */
const DEBOUNCE_MS = 150;

type SearchState =
  | { status: "idle" }
  | { status: "loading"; previous: SearchResults | null }
  | { status: "ready"; results: SearchResults }
  | { status: "error" };

function matches(label: string, term: string): boolean {
  return label.toLowerCase().includes(term.toLowerCase());
}

export function AppCommandPalette({ open, onOpenChange }: AppCommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const [isCreatingAgent, setIsCreatingAgent] = useState(false);

  const term = query.trim();

  // A fresh palette each time it opens, so the last search is not sitting in the
  // field when the user comes back for something else.
  useEffect(() => {
    if (!open) {
      setQuery("");
      setSearch({ status: "idle" });
    }
  }, [open]);

  useEffect(() => {
    if (!open || term === "") {
      setSearch({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    setSearch((current) => ({
      status: "loading",
      previous:
        current.status === "ready"
          ? current.results
          : current.status === "loading"
            ? current.previous
            : null,
    }));

    const timer = setTimeout(() => {
      fetch(`/api/shell/search?${new URLSearchParams({ q: term })}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          // Parsed, not trusted: a redirect to the sign-in page (an expired
          // session) answers 200 with HTML, which is not JSON and not results.
          const body = response.ok ? searchResultsSchema.safeParse(await response.json()) : null;
          setSearch(
            body !== null && body.success
              ? { status: "ready", results: body.data }
              : { status: "error" },
          );
        })
        .catch(() => {
          // Aborted because the query changed: the next effect owns the state.
          if (controller.signal.aborted) return;
          setSearch({ status: "error" });
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, term]);

  const results =
    search.status === "ready"
      ? search.results
      : search.status === "loading"
        ? search.previous
        : null;

  const groups: CommandGroup[] = [];

  if (results !== null) {
    groups.push(
      {
        id: "agents",
        heading: "Agents",
        items: results.agents.map(
          (agent): CommandItem => ({
            id: `agent-${agent.id}`,
            label: agent.name,
            description: agent.description ?? undefined,
            icon: <Icon icon={Robot01Icon} size="md" />,
            onSelect: () => router.push(`/agents/${agent.id}`),
          }),
        ),
      },
      {
        id: "calls",
        heading: "Calls",
        items: results.calls.map((call): CommandItem => {
          const label =
            formatPhoneNumber(call.toNumber) ?? formatPhoneNumber(call.fromNumber) ?? "Call";
          return {
            id: `call-${call.id}`,
            label,
            description: `${call.agentName} · ${relativeTime(new Date(call.createdAt))}`,
            trailing: call.status.replace(/_/g, " "),
            icon: <Icon icon={Call02Icon} size="md" />,
            onSelect: () => router.push(`/calls/${call.id}`),
          };
        }),
      },
      {
        id: "numbers",
        heading: "Numbers",
        items: results.numbers.map(
          (number): CommandItem => ({
            id: `number-${number.id}`,
            label: formatPhoneNumber(number.e164) ?? number.e164,
            description: number.label ?? undefined,
            icon: <Icon icon={TelephoneIcon} size="md" />,
            onSelect: () => router.push("/numbers"),
          }),
        ),
      },
      {
        id: "campaigns",
        heading: "Campaigns",
        items: results.campaigns.map(
          (campaign): CommandItem => ({
            id: `campaign-${campaign.id}`,
            label: campaign.name,
            trailing: campaign.status,
            icon: <Icon icon={Megaphone01Icon} size="md" />,
            onSelect: () => router.push(`/campaigns/${campaign.id}`),
          }),
        ),
      },
    );
  }

  const pages = ALL_NAV_ENTRIES.filter((entry) => term === "" || matches(entry.label, term));
  groups.push({
    id: "pages",
    heading: "Go to",
    items: pages.map(
      (entry): CommandItem => ({
        id: `page-${entry.href}`,
        label: entry.label,
        icon: <Icon icon={entry.icon} size="md" />,
        onSelect: () => router.push(entry.href),
      }),
    ),
  });

  const createActions: readonly CommandItem[] = [
    {
      id: "create-agent",
      label: "New agent",
      icon: <Icon icon={PlusSignIcon} size="md" />,
      onSelect: () => setIsCreatingAgent(true),
    },
    {
      id: "create-campaign",
      label: "New campaign",
      icon: <Icon icon={PlusSignIcon} size="md" />,
      onSelect: () => router.push("/campaigns/new"),
    },
  ].filter((action) => term === "" || matches(action.label, term) || matches("create", term));
  groups.push({ id: "create", heading: "Create", items: createActions });

  return (
    <>
      <CommandPalette
        open={open}
        onOpenChange={onOpenChange}
        title="Search VoxAI"
        placeholder="Search agents, calls, numbers, campaigns…"
        query={query}
        onQueryChange={setQuery}
        groups={groups}
        isLoading={search.status === "loading"}
        emptyMessage={
          search.status === "loading"
            ? "Searching…"
            : `No results for “${term}”. Try a name or a number.`
        }
        errorMessage={
          search.status === "error"
            ? "Search failed. Check your connection and try again."
            : undefined
        }
      />
      {/*
        Outside the palette, which closes the moment an item is chosen. The dialog
        has to outlive it, or "New agent" would open and unmount in the same tick.
      */}
      <CreateAgentDialog open={isCreatingAgent} onOpenChange={setIsCreatingAgent} />
    </>
  );
}
