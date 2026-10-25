import Link from "next/link";
import {
  ButtonLink,
  Card,
  Heading,
  Row,
  Sparkline,
  Stack,
  Status,
  Text,
  TextLink,
} from "@voxai/ui";
import type { AgentListItem } from "../lib/agent-list";

/**
 * The workspace's agents at a glance, on the home page: each one's state and how busy
 * its week has been, most active first. A business user thinks in agents ("is the
 * support agent working?") before calls, so the home page starts there too.
 *
 * At most six, with a link to the rest: this is a summary, and the agent list is where
 * they are searched and managed.
 */

const STATUS_COPY = {
  draft: { tone: "neutral", label: "Draft" },
  live: { tone: "success", label: "Live" },
  attention: { tone: "warning", label: "Needs attention" },
} as const;

const SHOWN = 6;

export type OverviewAgentsProps = { agents: readonly AgentListItem[] };

export function OverviewAgents({ agents }: OverviewAgentsProps) {
  if (agents.length === 0) return null;
  const shown = [...agents]
    .toSorted((left, right) => right.callsLast7Days - left.callsLast7Days)
    .slice(0, SHOWN);

  return (
    <Stack gap="md">
      <Row gap="md" align="center" justify="between">
        <Heading level={2} size="md">
          Your agents
        </Heading>
        <ButtonLink as={Link} href="/agents" variant="ghost" size="sm">
          {agents.length > SHOWN ? `All ${agents.length} agents` : "Manage agents"}
        </ButtonLink>
      </Row>
      <Row gap="md" align="stretch" className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((agent) => {
          const status = STATUS_COPY[agent.status];
          return (
            <Card key={agent.id} padding="md">
              <Stack gap="sm">
                <Row gap="sm" align="center" justify="between" wrap={false}>
                  <Text as="span" size="sm" weight="medium" truncate>
                    <TextLink as={Link} href={`/agents/${agent.id}`}>
                      {agent.name}
                    </TextLink>
                  </Text>
                  <Status tone={status.tone} size="sm">
                    {status.label}
                  </Status>
                </Row>
                <Row gap="md" align="end" justify="between" wrap={false}>
                  <Text size="xs" tone="muted">
                    {agent.callsLast7Days === 0
                      ? "No calls this week"
                      : `${agent.callsLast7Days} ${agent.callsLast7Days === 1 ? "call" : "calls"} this week`}
                  </Text>
                  {agent.callsLast7Days === 0 ? null : (
                    <Sparkline data={agent.dailyCalls} className="h-5 w-20" />
                  )}
                </Row>
              </Stack>
            </Card>
          );
        })}
      </Row>
    </Stack>
  );
}
