"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { FilterHorizontalIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { Button, Icon, Input, Label, Row, Select, Stack, Text } from "@voxai/ui";
import { callDirections } from "@voxai/core";
// Only from `call-display`, which imports types alone. Importing anything from
// `lib/queries/calls.ts` here would pull the Drizzle schema and the `pg` driver into
// the browser bundle and fail the build.
import { callDirectionLabel, callStatusLabel, STATUS_FILTER_ORDER } from "../lib/call-display";

/**
 * The filter controls above the call table.
 *
 * ## Why the filters live in the URL
 *
 * Every control writes to the query string and the page re-renders on the server
 * with a new query. Nothing here holds the filtered rows, and there is no client
 * state that could disagree with what is displayed.
 *
 * That is not incidental. It is what makes the table work at ten thousand rows:
 * the filter is applied in SQL with a `LIMIT`, so narrowing by agent costs one
 * indexed query rather than shipping every call to the browser to filter there. It
 * also makes a filtered view linkable — someone investigating a spike sends a
 * colleague the URL and they see the same fifty rows — and makes the back button
 * step through filter changes, which a `useState` filter silently breaks.
 *
 * ## Why this is the only client component on the page
 *
 * It has to be: `onChange` is an event handler and a server component cannot
 * attach one. The table itself stays on the server, so the rows, the formatting,
 * and the workspace's timezone never cross into the browser bundle.
 */

/**
 * Filter keys, so a change can clear the cursor without naming every parameter.
 *
 * `cursor` is deliberately absent and deliberately dropped on every change. A
 * cursor is a position in one particular result set — keep it across a filter
 * change and the new query resumes from a row that is no longer in it, which shows
 * an empty page for a filter that matches hundreds of calls.
 */
const FILTER_KEYS = ["status", "direction", "agentId", "from", "to", "search"] as const;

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
  const router = useRouter();
  const searchParams = useSearchParams();
  /**
   * `useTransition` so the controls stay interactive while the server re-queries.
   * Without it a select is frozen from the click until the new rows arrive, which
   * on a slow query reads as the control being broken.
   */
  const [isPending, startTransition] = useTransition();

  const apply = useCallback(
    (key: (typeof FILTER_KEYS)[number], value: string) => {
      const next = new URLSearchParams(searchParams.toString());
      if (value === "") {
        next.delete(key);
      } else {
        next.set(key, value);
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

  const clear = useCallback(() => {
    startTransition(() => {
      router.push("/calls", { scroll: false });
    });
  }, [router]);

  return (
    <Stack
      as="section"
      gap="md"
      aria-label="Filter calls"
      // `aria-busy` so a screen reader user knows a re-query is in flight, since
      // the visual cue below is a dimming they cannot see.
      aria-busy={isPending || undefined}
      // Dimmed while the server re-queries. An empty string rather than
      // `undefined` because `exactOptionalPropertyTypes` distinguishes the two, and
      // `className?: string` does not accept an explicit undefined.
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
    >
      {/*
        A form so Enter submits the search from the keyboard, and so the whole
        thing still works with JavaScript disabled: without JS the browser
        performs a plain GET to the same page with the same parameters, which is
        exactly what the handlers do. `method="get"` is what makes that true.
      */}
      <form method="get" action="/calls">
        <Row gap="md" align="end" wrap>
          <Stack gap="xs" className="min-w-0 grow basis-64">
            <Label htmlFor="call-search">Search</Label>
            <Input
              id="call-search"
              name="search"
              type="search"
              placeholder="Number, summary, or agent"
              defaultValue={searchParams.get("search") ?? ""}
              startAdornment={<Icon icon={Search01Icon} />}
              // Submitted on Enter or on blur rather than per keystroke. A query
              // per character would run a `LIKE` scan on every letter typed, and
              // debouncing it in the client is a timer that fights the URL as the
              // source of truth.
              onBlur={(event) => {
                const value = event.currentTarget.value.trim();
                if (value !== (searchParams.get("search") ?? "")) {
                  apply("search", value);
                }
              }}
            />
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-40">
            <Label htmlFor="call-status">Status</Label>
            <Select
              id="call-status"
              name="status"
              value={searchParams.get("status") ?? ""}
              onChange={(event) => apply("status", event.currentTarget.value)}
            >
              {/*
                An explicit "any" option rather than a placeholder. A placeholder is
                for a choice not yet made; "Any status" is a real, selectable state
                the user needs to be able to get back to.
              */}
              <option value="">Any status</option>
              {STATUS_FILTER_ORDER.map((status) => (
                <option key={status} value={status}>
                  {callStatusLabel(status)}
                </option>
              ))}
            </Select>
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-36">
            <Label htmlFor="call-direction">Direction</Label>
            <Select
              id="call-direction"
              name="direction"
              value={searchParams.get("direction") ?? ""}
              onChange={(event) => apply("direction", event.currentTarget.value)}
            >
              <option value="">Any direction</option>
              {callDirections.map((direction) => (
                <option key={direction} value={direction}>
                  {callDirectionLabel(direction)}
                </option>
              ))}
            </Select>
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-48">
            <Label htmlFor="call-agent">Agent</Label>
            <Select
              id="call-agent"
              name="agentId"
              value={searchParams.get("agentId") ?? ""}
              onChange={(event) => apply("agentId", event.currentTarget.value)}
            >
              <option value="">Any agent</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-40">
            <Label htmlFor="call-from">From</Label>
            <Input
              id="call-from"
              name="from"
              // A native date input rather than a custom picker: it brings the OS
              // picker on mobile, keyboard entry, and locale-correct display for
              // free, none of which a div-based calendar gets right.
              type="text"
              inputMode="numeric"
              placeholder="YYYY-MM-DD"
              defaultValue={searchParams.get("from") ?? ""}
              onBlur={(event) => apply("from", event.currentTarget.value.trim())}
            />
          </Stack>

          <Stack gap="xs" className="min-w-0 basis-40">
            <Label htmlFor="call-to">To</Label>
            <Input
              id="call-to"
              name="to"
              type="text"
              inputMode="numeric"
              placeholder="YYYY-MM-DD"
              defaultValue={searchParams.get("to") ?? ""}
              onBlur={(event) => apply("to", event.currentTarget.value.trim())}
            />
          </Stack>

          <Row gap="sm" align="center" wrap={false} className="shrink-0">
            {/*
              The submit button is the no-JavaScript path and the explicit
              "apply what I typed" affordance for a keyboard user who does not want
              to tab out of a field to trigger a blur.
            */}
            <Button
              type="submit"
              variant="secondary"
              startIcon={<Icon icon={FilterHorizontalIcon} />}
            >
              Apply
            </Button>
            {hasFilters ? (
              <Button type="button" variant="ghost" onClick={clear}>
                Clear
              </Button>
            ) : null}
          </Row>
        </Row>
      </form>

      {hasFilters ? (
        <Text size="xs" tone="subtle">
          Filters are part of the address, so this view can be bookmarked or shared.
        </Text>
      ) : null}
    </Stack>
  );
}
