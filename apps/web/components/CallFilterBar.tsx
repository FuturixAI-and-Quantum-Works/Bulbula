"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Button, Icon, Input, Row, SegmentedControl, Select, Stack } from "@voxai/ui";
import { callDirections } from "@voxai/core";
// Only from `call-display` and `date-range`, which import nothing but types and pure
// functions. Importing anything from `lib/queries/calls.ts` here would pull the
// Drizzle schema and the `pg` driver into the browser bundle and fail the build.
import { callDirectionLabel, callStatusLabel, STATUS_FILTER_ORDER } from "../lib/call-display";
import { callRanges, type CallRange } from "../lib/date-range";

/**
 * The filter controls above the call table.
 *
 * ## Filters apply the moment they change
 *
 * There is no Apply button. A select writes to the address on change, a date preset
 * on press, and the search box after a short pause in typing. Each one re-queries on
 * the server, so a filter costs one indexed query rather than shipping every call to
 * the browser, and the page never shows controls that disagree with the rows.
 *
 * ## Why the filters live in the URL
 *
 * Nothing here holds the filtered rows. A filtered view is linkable (someone
 * investigating a spike sends the address and a colleague sees the same rows), and the
 * back button steps through filter changes, which a `useState` filter silently breaks.
 *
 * ## Why this is the only client component on the page
 *
 * `onChange` is an event handler and a server component cannot attach one. The table
 * stays on the server, so the rows, the formatting and the workspace's timezone never
 * cross into the browser bundle.
 */

/**
 * Filter keys, so a change can clear the cursor without naming every parameter.
 *
 * `cursor` is deliberately absent and deliberately dropped on every change. A cursor
 * is a position in one particular result set: keep it across a filter change and the
 * new query resumes from a row that is no longer in it, which shows an empty page for
 * a filter that matches hundreds of calls.
 */
const FILTER_KEYS = ["status", "direction", "agentId", "range", "from", "to", "search"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

/** How long typing must pause before the search is sent. */
const SEARCH_DEBOUNCE_MS = 300;

const RANGE_LABELS = {
  today: "Today",
  "7d": "7 days",
  "30d": "30 days",
} as const satisfies Record<CallRange, string>;

type RangeChoice = "any" | "custom" | CallRange;

const RANGE_OPTIONS = [
  { value: "any", label: "Any time" },
  ...callRanges.map((range) => ({ value: range, label: RANGE_LABELS[range] })),
  { value: "custom", label: "Custom" },
] as const satisfies readonly { value: RangeChoice; label: string }[];

export type AgentOption = {
  readonly id: string;
  readonly name: string;
};

export type CallFilterBarProps = {
  agents: readonly AgentOption[];
  /** Whether any filter is set, which decides if "Clear" is offered. */
  hasFilters: boolean;
};

function isRange(value: string | null): value is CallRange {
  return callRanges.some((range) => range === value);
}

export function CallFilterBar({ agents, hasFilters }: CallFilterBarProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  /**
   * `useTransition` so the controls stay interactive while the server re-queries.
   * Without it a select is frozen from the click until the new rows arrive, which on
   * a slow query reads as the control being broken.
   */
  const [isPending, startTransition] = useTransition();

  const urlSearch = searchParams.get("search") ?? "";
  const [search, setSearch] = useState(urlSearch);

  const rangeParam = searchParams.get("range");
  const hasCustomDates = searchParams.has("from") || searchParams.has("to");
  // Custom is a mode the user can be in before any date is typed, so it is local
  // state seeded from the address rather than derived from it.
  const [customOpen, setCustomOpen] = useState(hasCustomDates);

  const update = useCallback(
    (patch: Partial<Record<FilterKey, string>>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === "") {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      // Always dropped. See the note on `FILTER_KEYS`.
      next.delete("cursor");

      const query = next.toString();
      startTransition(() => {
        // `scroll: false` so changing a filter does not throw the user back to the
        // top of the page. They are looking at the controls, which are already at
        // the top, and a jump on every keystroke of a search is disorienting.
        router.push(query === "" ? "/calls" : `/calls?${query}`, { scroll: false });
      });
    },
    [router, searchParams],
  );

  // The search is sent after typing pauses, not per keystroke: a query per character
  // would run a `LIKE` scan on every letter. The address stays the source of truth;
  // this only decides when the typed text is written to it.
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === urlSearch) return;
    const timer = setTimeout(() => update({ search: trimmed }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, urlSearch, update]);

  const clear = useCallback(() => {
    setSearch("");
    setCustomOpen(false);
    startTransition(() => {
      router.push("/calls", { scroll: false });
    });
  }, [router]);

  const rangeChoice: RangeChoice = customOpen ? "custom" : isRange(rangeParam) ? rangeParam : "any";

  return (
    <Stack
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
      {/*
        Search across the full width, then the filters beneath it, as the ElevenLabs
        conversation history lays them out: search is what most visits start with,
        so it gets the most room.
      */}
      <Input
        aria-label="Search calls"
        type="search"
        size="md"
        placeholder="Search calls by number, summary or agent..."
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        startAdornment={<Icon icon={Search01Icon} />}
        wrapperClassName="w-full"
      />

      <Row gap="sm" align="center" wrap>
        <Select
          aria-label="Status"
          size="sm"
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
          size="sm"
          value={searchParams.get("direction") ?? ""}
          onChange={(event) => update({ direction: event.currentTarget.value })}
          className="basis-36"
        >
          <option value="">Any direction</option>
          {callDirections.map((direction) => (
            <option key={direction} value={direction}>
              {callDirectionLabel(direction)}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Agent"
          size="sm"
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
      </Row>

      <Row gap="sm" align="center" wrap>
        <SegmentedControl
          label="Date range"
          options={RANGE_OPTIONS}
          value={rangeChoice}
          onChange={(choice) => {
            if (choice === "custom") {
              setCustomOpen(true);
              // A preset and typed dates cannot both apply, so opening Custom
              // drops the preset and leaves the dates for the user to enter.
              if (rangeParam !== null) update({ range: "" });
              return;
            }
            setCustomOpen(false);
            // Either clears the other kind of date filter, so the address never
            // holds a preset and typed dates that disagree.
            update({ range: choice === "any" ? "" : choice, from: "", to: "" });
          }}
        />

        {customOpen ? (
          <Row gap="sm" align="center" wrap={false}>
            <Input
              aria-label="From date"
              type="date"
              size="sm"
              value={searchParams.get("from") ?? ""}
              onChange={(event) => update({ from: event.currentTarget.value, range: "" })}
            />
            <Input
              aria-label="To date"
              type="date"
              size="sm"
              value={searchParams.get("to") ?? ""}
              onChange={(event) => update({ to: event.currentTarget.value, range: "" })}
            />
          </Row>
        ) : null}

        {hasFilters ? (
          <Button type="button" variant="ghost" size="sm" onClick={clear}>
            Clear filters
          </Button>
        ) : null}
      </Row>
    </Stack>
  );
}
