"use client";

import { useMemo, useState } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  Card,
  EmptyState,
  Icon,
  Input,
  Row,
  SegmentedControl,
  Select,
  Stack,
  Text,
} from "@voxai/ui";
import {
  ALL_LANGUAGES,
  agentLanguages,
  agentSorts,
  filterAgents,
  filterByLanguage,
  filterByStatus,
  isAgentSort,
  sortAgents,
  summarizeAgents,
  summaryLine,
  type AgentListItem,
  type AgentSort,
  type AgentStatusFilter,
} from "../lib/agent-list";
import { AgentTable } from "./AgentTable";

/**
 * The populated agent list: search, a status filter, a language filter and a sort over
 * a row per agent, with one line saying what the workspace has.
 *
 * Search, filters and sort run over rows the server already loaded, so typing never
 * waits on a request. The counts on the status filter are for the whole workspace, not
 * for what the other controls leave, so a number never changes under the cursor.
 */

export type AgentListProps = {
  agents: readonly AgentListItem[];
};

export function AgentList({ agents }: AgentListProps) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<AgentStatusFilter>("all");
  const [language, setLanguage] = useState(ALL_LANGUAGES);
  const [sort, setSort] = useState<AgentSort>("recent");

  const summary = useMemo(() => summarizeAgents(agents), [agents]);
  const languages = useMemo(() => agentLanguages(agents), [agents]);
  const visible = useMemo(
    () =>
      sortAgents(
        filterByLanguage(filterByStatus(filterAgents(agents, query), status), language),
        sort,
      ),
    [agents, query, status, language, sort],
  );
  const isFiltering = query.trim() !== "" || status !== "all" || language !== ALL_LANGUAGES;
  // A filter that cannot narrow the list is one more control to read past. The status
  // filter shows once agents differ in status, the language filter once they differ in
  // language, and each stays while it is narrowing so it can be undone.
  const statusKinds = [summary.live, summary.attention, summary.draft].filter((n) => n > 0);
  const showsStatus = statusKinds.length > 1 || status !== "all";
  const showsLanguage = languages.length > 1 || language !== ALL_LANGUAGES;

  function clearFilters(): void {
    setQuery("");
    setStatus("all");
    setLanguage(ALL_LANGUAGES);
  }

  return (
    <Stack gap="lg">
      <Stack gap="sm">
        <Row as="div" role="search" gap="md" align="center">
          <Input
            type="search"
            size="md"
            aria-label="Search agents"
            placeholder="Search by name, description or number"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            startAdornment={<Icon icon={Search01Icon} />}
            wrapperClassName="grow basis-48 min-w-0"
          />
          {showsStatus ? (
            <SegmentedControl
              label="Filter by status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "All", count: summary.total },
                { value: "live", label: "Live", count: summary.live },
                { value: "attention", label: "Needs attention", count: summary.attention },
                { value: "draft", label: "Draft", count: summary.draft },
              ]}
            />
          ) : null}
          {showsLanguage ? (
            <Select
              aria-label="Filter by language"
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              wrapperClassName="w-44"
            >
              <option value={ALL_LANGUAGES}>All languages</option>
              {languages.map((option) => (
                <option key={option.tag} value={option.tag}>
                  {option.label}
                </option>
              ))}
            </Select>
          ) : null}
          <Select
            aria-label="Sort agents"
            value={sort}
            onChange={(event) => {
              const next = event.target.value;
              if (isAgentSort(next)) setSort(next);
            }}
            wrapperClassName="w-56"
          >
            {agentSorts.map((option) => (
              <option key={option.value} value={option.value}>
                {`Sort: ${option.label}`}
              </option>
            ))}
          </Select>
        </Row>

        {/*
          Announced politely so a screen reader user typing in the search hears how many
          agents remain, which is the feedback a sighted user gets from the rows moving.
          Empty until something narrows the list: before that the rows and the status
          counts already say what the workspace has. The region stays mounted so the first
          change is announced.
        */}
        <Text size="xs" tone="subtle" role="status" aria-live="polite">
          {isFiltering ? `${visible.length} of ${summaryLine(summary)}` : null}
        </Text>
      </Stack>

      {visible.length === 0 ? (
        <Card padding="none">
          <EmptyState
            compact
            icon={<Icon icon={Search01Icon} size="display" />}
            title="No agents match"
            description="Search looks at agent names, descriptions and numbers. The filters narrow it further."
            action={
              <Button variant="secondary" onClick={clearFilters}>
                Clear search and filters
              </Button>
            }
          />
        </Card>
      ) : (
        <AgentTable agents={visible} />
      )}
    </Stack>
  );
}
