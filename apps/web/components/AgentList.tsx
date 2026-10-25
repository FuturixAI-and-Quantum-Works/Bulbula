"use client";

import { useMemo, useState } from "react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { Button, Card, EmptyState, Icon, Input, Row, Select, Stack, Text } from "@voxai/ui";
import {
  agentSorts,
  filterAgents,
  isAgentSort,
  sortAgents,
  type AgentListItem,
  type AgentSort,
} from "../lib/agent-list";
import { AgentTable } from "./AgentTable";

/**
 * The populated agent list: a full-width search, sort, and a row per agent.
 *
 * After the ElevenLabs agents list: search across the width of the page, then a
 * table. Search and sort run over rows the server already loaded, so typing never
 * waits on a request.
 */

export type AgentListProps = {
  agents: readonly AgentListItem[];
};

export function AgentList({ agents }: AgentListProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<AgentSort>("recent");

  const visible = useMemo(
    () => sortAgents(filterAgents(agents, query), sort),
    [agents, query, sort],
  );
  const isFiltering = query.trim() !== "";

  return (
    <Stack gap="md">
      <Row gap="md" align="center" justify="between" wrap={false}>
        <Input
          type="search"
          size="md"
          aria-label="Search agents"
          placeholder="Search agents..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          startAdornment={<Icon icon={Search01Icon} />}
          wrapperClassName="w-full min-w-0 grow"
        />
        <Row gap="sm" align="center" wrap={false} className="shrink-0">
          <Text as="span" size="sm" tone="muted" className="whitespace-nowrap">
            Sort by
          </Text>
          <Select
            aria-label="Sort agents"
            value={sort}
            onChange={(event) => {
              const next = event.target.value;
              if (isAgentSort(next)) setSort(next);
            }}
          >
            {agentSorts.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Row>
      </Row>

      {/*
        Announced politely so a screen reader user typing in the search hears how many
        agents remain, which is the feedback a sighted user gets from the cards moving.
      */}
      <Text size="xs" tone="subtle" role="status" aria-live="polite">
        {isFiltering
          ? `${visible.length} of ${agents.length} ${agents.length === 1 ? "agent" : "agents"}`
          : `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
      </Text>

      {visible.length === 0 ? (
        <Card padding="none">
          <EmptyState
            compact
            icon={<Icon icon={Search01Icon} size="display" />}
            title="No agents match that search"
            description="Search looks at agent names, descriptions and numbers."
            action={
              <Button variant="secondary" onClick={() => setQuery("")}>
                Clear search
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
