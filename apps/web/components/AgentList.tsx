"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search01Icon, TelephoneIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  Card,
  EmptyState,
  Icon,
  Input,
  Row,
  Select,
  Sparkline,
  Stack,
  Status,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
} from "@voxai/ui";
import {
  agentSorts,
  filterAgents,
  isAgentSort,
  sortAgents,
  type AgentListItem,
  type AgentSort,
  type AgentStatus,
} from "../lib/agent-list";
import { AgentBlockerList } from "./AgentBlockerList";
import { AgentRowActions } from "./AgentRowActions";
import { AgentTestButton } from "./AgentTestButton";

/**
 * The populated agent list: search, sort, and one row per agent.
 *
 * A client component for the two controls only. Search and sort run over rows the
 * server already loaded, so typing never waits on a request, and nothing is lost
 * by it: a workspace has tens of agents, not tens of thousands.
 *
 * A real `<table>` because the screen's job is comparing values down a column, and
 * that is what gives a screen reader the column header with each cell.
 */

const STATUS_COPY = {
  draft: { tone: "neutral", label: "Draft" },
  live: { tone: "success", label: "Live" },
  attention: { tone: "warning", label: "Needs attention" },
} as const satisfies Record<
  AgentStatus,
  { tone: "neutral" | "success" | "warning"; label: string }
>;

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
        agents remain, which is the feedback a sighted user gets from the rows moving.
      */}
      <Text size="xs" tone="subtle" role="status" aria-live="polite">
        {isFiltering
          ? `${visible.length} of ${agents.length} ${agents.length === 1 ? "agent" : "agents"}`
          : `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
      </Text>

      <Card padding="none">
        {visible.length === 0 ? (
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
        ) : (
          <Table caption="Agents in this workspace">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Agent</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Last call</TableHeaderCell>
                <TableHeaderCell>Calls, last 7 days</TableHeaderCell>
                <TableHeaderCell>Numbers</TableHeaderCell>
                {/* A name for assistive technology rather than a visible label. */}
                <TableHeaderCell labelHidden>Actions</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visible.map((agent) => {
                const status = STATUS_COPY[agent.status];
                return (
                  <TableRow key={agent.id} interactive>
                    <TableCell className="align-top">
                      <Stack gap="xs">
                        {/*
                          The link is on the name rather than the row. A row-wide
                          target cannot contain the actions without one swallowing the
                          other's clicks, and a real anchor is middle-clickable.
                        */}
                        <Text as="span" size="sm" weight="medium">
                          <TextLink as={Link} href={`/agents/${agent.id}`}>
                            {agent.name}
                          </TextLink>
                        </Text>
                        {agent.description === null ? null : (
                          <Text size="xs" tone="muted" clamp={2}>
                            {agent.description}
                          </Text>
                        )}
                        <AgentBlockerList blockers={agent.blockers} agentName={agent.name} />
                      </Stack>
                    </TableCell>

                    <TableCell nowrap className="align-top">
                      <Row gap="sm" align="baseline" wrap={false}>
                        <Status tone={status.tone}>{status.label}</Status>
                        {agent.version === null ? null : (
                          <Text as="span" size="xs" tone="subtle" mono>
                            v{agent.version}
                          </Text>
                        )}
                      </Row>
                    </TableCell>

                    <TableCell nowrap className="align-top">
                      {agent.lastCall === null ? (
                        <Text size="sm" tone="subtle">
                          Never
                        </Text>
                      ) : (
                        // The relative time is what a scan wants; the exact moment is
                        // what correlating a call with a complaint needs.
                        <Text as="span" size="sm" title={agent.lastCall.title}>
                          {agent.lastCall.label}
                        </Text>
                      )}
                    </TableCell>

                    <TableCell nowrap className="align-top">
                      {agent.callsLast7Days === 0 ? (
                        <Text size="sm" tone="subtle" title={`${agent.callCount} calls in total`}>
                          None
                        </Text>
                      ) : (
                        <Row gap="md" align="center" wrap={false}>
                          <Text
                            as="span"
                            size="sm"
                            mono
                            className="min-w-6 text-end"
                            title={`${agent.callCount} calls in total`}
                          >
                            {agent.callsLast7Days}
                          </Text>
                          <Sparkline data={agent.dailyCalls} className="h-5 w-20" />
                        </Row>
                      )}
                    </TableCell>

                    <TableCell nowrap className="align-top">
                      {agent.phoneNumbers.length === 0 ? (
                        <Text size="sm" tone="subtle">
                          None
                        </Text>
                      ) : (
                        <Stack gap="xs">
                          {agent.phoneNumbers.map((number) => (
                            <Row key={number} gap="xs" align="center" wrap={false}>
                              <Icon icon={TelephoneIcon} size="xs" />
                              <Text as="span" size="sm" mono>
                                {number}
                              </Text>
                            </Row>
                          ))}
                        </Stack>
                      )}
                    </TableCell>

                    <TableCell align="end" className="align-top">
                      <Row gap="xs" align="center" justify="end" wrap={false}>
                        <AgentTestButton agentName={agent.name} />
                        <AgentRowActions
                          agentId={agent.id}
                          agentName={agent.name}
                          phoneNumbers={agent.rawPhoneNumbers}
                          callCount={agent.callCount}
                        />
                      </Row>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </Stack>
  );
}
