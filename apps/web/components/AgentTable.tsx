import Link from "next/link";
import {
  Row,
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
import type { AgentListItem, AgentStatus } from "../lib/agent-list";
import { AgentBlockerList } from "./AgentBlockerList";
import { AgentRowActions } from "./AgentRowActions";
import { AgentTestButton } from "./AgentTestButton";

/**
 * The agents, one row each, after the ElevenLabs agents list.
 *
 * A table rather than cards: once a workspace has more than a few agents, the
 * questions are comparisons down a column (which is live, which has been busy,
 * which answers on which number), and a table answers those at a glance where a
 * grid of cards makes the eye zigzag. What still blocks a draft sits under its
 * name, so the row says what to fix where the name is read.
 */

const STATUS_COPY = {
  draft: { tone: "neutral", label: "Draft" },
  live: { tone: "success", label: "Live" },
  attention: { tone: "warning", label: "Needs attention" },
} as const satisfies Record<
  AgentStatus,
  { tone: "neutral" | "success" | "warning"; label: string }
>;

export type AgentTableProps = { agents: readonly AgentListItem[] };

export function AgentTable({ agents }: AgentTableProps) {
  return (
    <Table caption="Agents">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Name</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
          <TableHeaderCell>Number</TableHeaderCell>
          <TableHeaderCell>This week</TableHeaderCell>
          <TableHeaderCell>Last call</TableHeaderCell>
          <TableHeaderCell align="end" labelHidden>
            Actions
          </TableHeaderCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {agents.map((agent) => (
          <AgentTableRow key={agent.id} agent={agent} />
        ))}
      </TableBody>
    </Table>
  );
}

function AgentTableRow({ agent }: { agent: AgentListItem }) {
  const status = STATUS_COPY[agent.status];
  return (
    <TableRow>
      <TableCell>
        <Stack gap="xs" className="min-w-0">
          {/* The name is the link, so the actions in the last cell keep their own clicks. */}
          <Text as="span" weight="medium">
            <TextLink as={Link} href={`/agents/${agent.id}`}>
              {agent.name}
            </TextLink>
          </Text>
          {agent.description === null ? null : (
            <Text size="sm" tone="muted" clamp={2}>
              {agent.description}
            </Text>
          )}
          <AgentBlockerList blockers={agent.blockers} agentName={agent.name} />
        </Stack>
      </TableCell>
      <TableCell nowrap>
        <Status tone={status.tone}>{status.label}</Status>
      </TableCell>
      <TableCell nowrap>
        {agent.phoneNumbers.length === 0 ? (
          <Text as="span" size="sm" tone="subtle">
            None
          </Text>
        ) : (
          <Stack gap="none">
            {agent.phoneNumbers.map((number) => (
              <Text key={number} as="span" size="sm" mono>
                {number}
              </Text>
            ))}
          </Stack>
        )}
      </TableCell>
      <TableCell nowrap>
        {agent.callsLast7Days === 0 ? (
          <Text as="span" size="sm" tone="subtle">
            No calls
          </Text>
        ) : (
          <Row gap="sm" align="center" wrap={false}>
            <Sparkline data={agent.dailyCalls} className="h-5 w-16" />
            <Text as="span" size="sm" tone="muted" title={`${agent.callCount} calls in total`}>
              {agent.callsLast7Days}
            </Text>
          </Row>
        )}
      </TableCell>
      <TableCell nowrap>
        <Text as="span" size="sm" tone="muted" title={agent.lastCall?.title}>
          {agent.lastCall === null ? "Never" : agent.lastCall.label}
        </Text>
      </TableCell>
      <TableCell align="end" nowrap>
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
}
