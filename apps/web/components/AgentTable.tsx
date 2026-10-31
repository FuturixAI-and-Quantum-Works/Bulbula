import Link from "next/link";
import { Alert02Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Icon,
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
 * The agents, one row each.
 *
 * A table rather than cards: once a workspace has more than a few agents, the
 * questions are comparisons down a column (which is live, which has been busy,
 * which answers on which number), and a table answers those at a glance where a
 * grid of cards makes the eye zigzag. What still blocks an agent sits under its
 * name, so the row says what to fix where the name is read.
 */

function StatusBadge({ status }: { status: AgentStatus }) {
  switch (status) {
    case "live":
      return (
        <Badge tone="success" startIcon={<Icon icon={CheckmarkCircle02Icon} size="sm" />}>
          Live
        </Badge>
      );
    case "attention":
      return (
        <Badge tone="warning" startIcon={<Icon icon={Alert02Icon} size="sm" />}>
          Needs attention
        </Badge>
      );
    case "draft":
      return <Badge tone="neutral">Draft</Badge>;
  }
}

export type AgentTableProps = { agents: readonly AgentListItem[] };

export function AgentTable({ agents }: AgentTableProps) {
  return (
    <Table caption="Agents">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Agent</TableHeaderCell>
          <TableHeaderCell>Language and voice</TableHeaderCell>
          <TableHeaderCell>Number</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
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
  return (
    <TableRow>
      <TableCell className="min-w-52">
        <Stack gap="xs" className="min-w-0">
          {/* The name is the link, so the actions in the last cell keep their own clicks. */}
          <Text as="span" weight="medium">
            <TextLink as={Link} href={`/agents/${agent.id}`}>
              {agent.name}
            </TextLink>
          </Text>
          {agent.description === null ? null : (
            <Text size="xs" tone="subtle" clamp={2}>
              {agent.description}
            </Text>
          )}
          <AgentBlockerList blockers={agent.blockers} agentName={agent.name} />
        </Stack>
      </TableCell>

      <TableCell>
        {agent.language === null ? (
          <Text as="span" size="sm" tone="subtle">
            Not set
          </Text>
        ) : (
          <Stack gap="none">
            <Text as="span" size="sm">
              {agent.language}
            </Text>
            {agent.voice === null ? null : (
              <Text as="span" size="xs" tone="subtle">
                {agent.voice}
              </Text>
            )}
          </Stack>
        )}
      </TableCell>

      <TableCell nowrap>
        {agent.phoneNumbers.length === 0 ? (
          <Text as="span" size="sm" tone="subtle">
            None
          </Text>
        ) : (
          <Stack gap="none">
            {agent.phoneNumbers.map((number) => (
              <Text key={number} as="span" mono>
                {number}
              </Text>
            ))}
          </Stack>
        )}
      </TableCell>

      <TableCell nowrap>
        <StatusBadge status={agent.status} />
      </TableCell>

      <TableCell nowrap>
        {agent.callsLast7Days === 0 ? (
          <Text as="span" size="sm" tone="subtle">
            No calls
          </Text>
        ) : (
          <Row gap="md" align="center" wrap={false}>
            <Sparkline data={agent.dailyCalls} variant="bars" className="h-6 w-10" />
            <Stack gap="none" title={`${agent.callCount.toLocaleString("en-US")} calls in total`}>
              <Text as="span" size="sm">
                <Text as="span" mono>
                  {agent.callsLast7Days.toLocaleString("en-US")}
                </Text>{" "}
                {agent.callsLast7Days === 1 ? "call" : "calls"}
              </Text>
              <Text as="span" size="xs" tone="subtle">
                {agent.minutesLast7Days.toLocaleString("en-US")} min
              </Text>
            </Stack>
          </Row>
        )}
      </TableCell>

      <TableCell nowrap>
        {agent.isOnCall ? (
          <Status tone="live">On a call</Status>
        ) : (
          <Text as="span" size="sm" tone="muted" title={agent.lastCall?.title}>
            {agent.lastCall === null ? "Never" : agent.lastCall.label}
          </Text>
        )}
      </TableCell>

      <TableCell align="end" nowrap>
        <Row gap="xs" align="center" justify="end" wrap={false}>
          <AgentTestButton agentId={agent.id} agentName={agent.name} status={agent.status} />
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
