"use client";

import { useEffect, useRef, useState } from "react";
import { FilterHorizontalIcon, Search01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Drawer,
  Field,
  Icon,
  Input,
  Row,
  Select,
  SheetBody,
  SheetFooter,
  Stack,
} from "@voxai/ui";
import { callDirections } from "@voxai/core";
import { callDirectionLabel, callStatusLabel, STATUS_FILTER_ORDER } from "../lib/call-display";
import { CallDateRange } from "./CallDateRange";
import { useCallFilters } from "./use-call-filters";

/**
 * The search box above the call log, and a Filters button for everything else.
 *
 * Search stays on the page because it is what people reach for. The date range, agent,
 * status and direction move into a panel from the trailing edge: four controls side by
 * side were a second toolbar above the list and wrapped into three rows on a phone. The
 * button carries how many of them are set, so a filtered list never looks like the
 * whole history.
 *
 * ## Filters apply the moment they change
 *
 * There is no Apply button. A select writes to the address on change and the search box
 * after a short pause in typing. Each one re-queries on the server, so a filter costs
 * one indexed query rather than shipping every call to the browser, and the list behind
 * the panel is already the answer when it closes.
 */

/** How long typing must pause before the search is sent. */
const SEARCH_DEBOUNCE_MS = 300;

/** The keys the panel sets, counted for the badge on its button. Search is not one of them. */
const PANEL_KEYS = ["agentId", "status", "direction", "range", "from", "to"] as const;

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
  const [panelOpen, setPanelOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const urlSearch = searchParams.get("search") ?? "";
  const [search, setSearch] = useState(urlSearch);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === urlSearch) return;
    const timer = setTimeout(() => update({ search: trimmed }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, urlSearch, update]);

  // "From" and "to" are one filter, the dates, so they count once.
  const panelCount = new Set(
    PANEL_KEYS.filter((key) => searchParams.has(key)).map((key) =>
      key === "from" || key === "to" ? "range" : key,
    ),
  ).size;

  const clearAll = () => {
    setSearch("");
    clear();
  };

  return (
    <Row
      as="section"
      gap="sm"
      wrap={false}
      aria-label="Filter calls"
      aria-busy={isPending || undefined}
      className={isPending ? "opacity-70 transition-opacity duration-fast" : ""}
    >
      <Input
        aria-label="Search calls"
        type="search"
        size="md"
        placeholder="Search number, summary or agent"
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
        startAdornment={<Icon icon={Search01Icon} />}
        wrapperClassName="min-w-0 flex-1"
      />

      <Button
        ref={buttonRef}
        type="button"
        variant="secondary"
        startIcon={<Icon icon={FilterHorizontalIcon} />}
        onClick={() => setPanelOpen(true)}
        aria-label={panelCount === 0 ? "Filters" : `Filters, ${panelCount} set`}
      >
        Filters
        {panelCount === 0 ? null : (
          <Badge tone="info" size="sm" className="ms-1">
            {String(panelCount)}
          </Badge>
        )}
      </Button>

      {hasFilters ? (
        <Button type="button" variant="ghost" onClick={clearAll} className="max-sm:hidden">
          Clear
        </Button>
      ) : null}

      <Drawer
        open={panelOpen}
        onOpenChange={setPanelOpen}
        title="Filter calls"
        description="The list updates as you choose."
        side="end"
        width="wide"
        restoreFocusTo={buttonRef}
      >
        <SheetBody>
          <Stack gap="lg">
            <CallDateRange hasFilters={hasFilters} />

            <Field label="Agent">
              {(control) => (
                <Select
                  {...control}
                  size="md"
                  value={searchParams.get("agentId") ?? ""}
                  onChange={(event) => update({ agentId: event.currentTarget.value })}
                >
                  <option value="">Any agent</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <Field label="Status">
              {(control) => (
                <Select
                  {...control}
                  size="md"
                  value={searchParams.get("status") ?? ""}
                  onChange={(event) => update({ status: event.currentTarget.value })}
                >
                  {/*
                    An explicit "any" option rather than a placeholder: "Any status" is a
                    real, selectable state the user needs to be able to get back to.
                  */}
                  <option value="">Any status</option>
                  {STATUS_FILTER_ORDER.map((status) => (
                    <option key={status} value={status}>
                      {callStatusLabel(status)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>

            <Field label="Direction">
              {(control) => (
                <Select
                  {...control}
                  size="md"
                  value={searchParams.get("direction") ?? ""}
                  onChange={(event) => update({ direction: event.currentTarget.value })}
                >
                  <option value="">Any direction</option>
                  {callDirections.map((direction) => (
                    <option key={direction} value={direction}>
                      {callDirectionLabel(direction)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </Stack>
        </SheetBody>
        <SheetFooter>
          <Row gap="sm" justify={hasFilters ? "between" : "end"} align="center">
            {hasFilters ? (
              <Button type="button" variant="ghost" onClick={clearAll}>
                Clear filters
              </Button>
            ) : null}
            <Button type="button" variant="primary" onClick={() => setPanelOpen(false)}>
              Show calls
            </Button>
          </Row>
        </SheetFooter>
      </Drawer>
    </Row>
  );
}
