"use client";

import { useEffect, useState } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Button, Icon, Input, Row, Select } from "@voxai/ui";
import { callDirections } from "@voxai/core";
// Only from `call-display` and `date-range`, which import nothing but types and pure
// functions. Importing anything from `lib/queries/calls.ts` here would pull the
// Drizzle schema and the `pg` driver into the browser bundle and fail the build.
import { callDirectionLabel, callStatusLabel, STATUS_FILTER_ORDER } from "../lib/call-display";
import { useCallFilters } from "./use-call-filters";

/**
 * The search and the selects above the call table.
 *
 * ## Filters apply the moment they change
 *
 * There is no Apply button. A select writes to the address on change and the search box
 * after a short pause in typing. Each one re-queries on the server, so a filter costs
 * one indexed query rather than shipping every call to the browser, and the page never
 * shows controls that disagree with the rows. The date range is its own control
 * (`CallDateRange`), because the design puts it beside the quick views; both write the
 * same URL through `useCallFilters`.
 *
 * ## Why this is a client component
 *
 * `onChange` is an event handler and a server component cannot attach one. The table
 * stays on the server, so the rows, the formatting and the workspace's timezone never
 * cross into the browser bundle.
 */

/** How long typing must pause before the search is sent. */
const SEARCH_DEBOUNCE_MS = 300;

export type AgentOption = {
  readonly id: string;
  readonly name: string;
};

export type CallFilterBarProps = {
  agents: readonly AgentOption[];
  /** Whether any filter is set, which decides if "Clear" is offered. */
  hasFilters: boolean;
};

export function CallFilterBar({ agents, hasFilters }: CallFilterBarProps) {
  const { searchParams, update, clear, isPending } = useCallFilters();

  const urlSearch = searchParams.get("search") ?? "";
  const [search, setSearch] = useState(urlSearch);

  // The search is sent after typing pauses, not per keystroke: a query per character
  // would run a `LIKE` scan on every letter. The address stays the source of truth;
  // this only decides when the typed text is written to it.
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === urlSearch) return;
    const timer = setTimeout(() => update({ search: trimmed }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, urlSearch, update]);

  return (
    <Row
      as="section"
      gap="sm"
      aria-label="Filter calls"
      // `aria-busy` so a screen reader user knows a re-query is in flight, since the
      // visual cue below is a dimming they cannot see.
      aria-busy={isPending || undefined}
      // Dimmed while the server re-queries. An empty string rather than `undefined`
      // because `exactOptionalPropertyTypes` distinguishes the two, and
      // `className?: string` does not accept an explicit undefined.
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
    >
      <Input
        aria-label="Search calls"
        type="search"
        size="md"
        placeholder="Search by number, summary or agent"
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        startAdornment={<Icon icon={Search01Icon} />}
        wrapperClassName="grow basis-64"
      />

      <Select
        aria-label="Agent"
        size="md"
        value={searchParams.get("agentId") ?? ""}
        onChange={(event) => update({ agentId: event.currentTarget.value })}
        className="basis-48"
      >
        <option value="">Any agent</option>
        {agents.map((agent) => (
          <option key={agent.id} value={agent.id}>
            {agent.name}
          </option>
        ))}
      </Select>

      <Select
        aria-label="Status"
        size="md"
        value={searchParams.get("status") ?? ""}
        onChange={(event) => update({ status: event.currentTarget.value })}
        className="basis-40"
      >
        {/*
          An explicit "any" option rather than a placeholder. A placeholder is for a
          choice not yet made; "Any status" is a real, selectable state the user
          needs to be able to get back to.
        */}
        <option value="">Any status</option>
        {STATUS_FILTER_ORDER.map((status) => (
          <option key={status} value={status}>
            {callStatusLabel(status)}
          </option>
        ))}
      </Select>

      <Select
        aria-label="Direction"
        size="md"
        value={searchParams.get("direction") ?? ""}
        onChange={(event) => update({ direction: event.currentTarget.value })}
        className="basis-40"
      >
        <option value="">Any direction</option>
        {callDirections.map((direction) => (
          <option key={direction} value={direction}>
            {callDirectionLabel(direction)}
          </option>
        ))}
      </Select>

      {hasFilters ? (
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setSearch("");
            clear();
          }}
        >
          Clear filters
        </Button>
      ) : null}
    </Row>
  );
}
