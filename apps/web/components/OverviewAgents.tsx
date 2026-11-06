import Link from "next/link";
import { Mic01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Card,
  Heading,
  Icon,
  IconLink,
  Row,
  Sparkline,
  Stack,
  Text,
  TextLink,
} from "@voxai/ui";
import type { AgentListItem } from "../lib/agent-list";

/**
 * The workspace's agents at a glance, on the home page: each one's state and how busy
 * its week has been, in the order given: the page passes them most active first. A business user thinks in agents ("is the
 * support agent working?") before calls, so the home page starts there too.
 *
 * Each row ends in a saffron mic that opens the agent, where a test call is made. The
 * mic is the voice colour on purpose: it is the one control on the page that starts a
 * conversation with an agent.
 *
 * At most five, with a link to the rest: this is a summary, and the agent list is where
 * they are searched and managed.
 */

const STATUS_COPY = {
  draft: { tone: "neutral", label: "Draft" },
  live: { tone: "success", label: "Live" },
  attention: { tone: "warning", label: "Needs attention" },
} as const;

const SHOWN = 5;

export type OverviewAgentsProps = { agents: readonly AgentListItem[] };

export function OverviewAgents({ agents }: OverviewAgentsProps) {
  if (agents.length === 0) return null;
  const shown = agents.slice(0, SHOWN);

  return (
    <Stack gap="md" as="section" aria-labelledby="overview-agents">
      <Row gap="md" align="baseline" justify="between">
        <Heading level={2} size="lg" id="overview-agents">
          Your agents
        </Heading>
        <TextLink as={Link} href="/agents" tone="accent" variant="quiet">
          <Text as="span" size="sm" tone="inherit">
            {agents.length > SHOWN ? `All ${agents.length} agents` : "Manage agents"}
          </Text>
        </TextLink>
      </Row>
      <Stack as="ul" gap="sm" className="list-none m-0 p-0">
        {shown.map((agent) => {
          const status = STATUS_COPY[agent.status];
          return (
            <Card as="li" key={agent.id} padding="md">
              <Row gap="md" align="center" wrap={false}>
                <Stack gap="xs" className="min-w-0 flex-1">
                  <Row gap="sm" align="center" justify="between">
                    <Text as="span" size="sm" weight="medium" truncate>
                      <TextLink
                        as={Link}
                        href={`/agents/${agent.id}`}
                        tone="inherit"
                        variant="quiet"
                      >
                        {agent.name}
                      </TextLink>
                    </Text>
                    <Badge tone={status.tone} size="sm">
                      {status.label}
                    </Badge>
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
                <IconLink
                  as={Link}
                  href={`/agents/${agent.id}`}
                  label={`Test call with ${agent.name}`}
                  variant="voice"
                  icon={<Icon icon={Mic01Icon} />}
                />
              </Row>
            </Card>
          );
        })}
      </Stack>
    </Stack>
  );
}
