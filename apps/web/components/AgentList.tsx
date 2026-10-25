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
import { AgentCard } from "./AgentCard";

/**
 * The populated agent list: search, sort, and a card per agent.
 *
 * Cards rather than a table: a workspace has a handful of agents, and each one is read
 * as a whole — is it working, where does it answer, has it been busy — rather than
 * compared down a column. Search and sort run over rows the server already loaded, so
 * typing never waits on a request.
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
      <Row gap="md" align="center" justify="between">
        <Input
          type="search"
          size="md"
          aria-label="Search agents"
          placeholder="Search by name or number"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          startAdornment={<Icon icon={Search01Icon} />}
          wrapperClassName="w-full max-w-sm"
        />
        <Row gap="sm" align="center" wrap={false}>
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
        <Row gap="lg" align="stretch" className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </Row>
      )}
    </Stack>
  );
}
