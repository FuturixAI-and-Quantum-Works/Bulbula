import Link from "next/link";
import { TelephoneIcon } from "@hugeicons/core-free-icons";
import { Card, Heading, Icon, Row, Sparkline, Stack, Status, Text, TextLink } from "@voxai/ui";
import type { AgentListItem, AgentStatus } from "../lib/agent-list";
import { AgentBlockerList } from "./AgentBlockerList";
import { AgentRowActions } from "./AgentRowActions";
import { AgentTestButton } from "./AgentTestButton";

/**
 * One agent in the list: whether it is working, where it answers, and how busy it has
 * been, with talking to it one click away.
 *
 * The name is the link rather than the whole card: the card also holds actions, and a
 * card-wide link would swallow their clicks. A real anchor is middle-clickable too.
 */

const STATUS_COPY = {
  draft: { tone: "neutral", label: "Draft" },
  live: { tone: "success", label: "Live" },
  attention: { tone: "warning", label: "Needs attention" },
} as const satisfies Record<
  AgentStatus,
  { tone: "neutral" | "success" | "warning"; label: string }
>;

export type AgentCardProps = { agent: AgentListItem };

export function AgentCard({ agent }: AgentCardProps) {
  const status = STATUS_COPY[agent.status];
  return (
    <Card padding="lg">
      <Stack gap="md" className="h-full">
        <Row gap="sm" align="start" justify="between" wrap={false}>
          <Stack gap="xs" className="min-w-0">
            <Heading level={2} size="sm">
              <TextLink as={Link} href={`/agents/${agent.id}`}>
                {agent.name}
              </TextLink>
            </Heading>
            {agent.description === null ? null : (
              <Text size="sm" tone="muted" clamp={2}>
                {agent.description}
              </Text>
            )}
          </Stack>
          <Status tone={status.tone}>{status.label}</Status>
        </Row>

        <AgentBlockerList blockers={agent.blockers} agentName={agent.name} />

        <Row gap="lg" align="end" justify="between">
          <Stack gap="xs">
            {agent.phoneNumbers.length === 0 ? (
              <Text size="sm" tone="subtle">
                No number for incoming calls
              </Text>
            ) : (
              agent.phoneNumbers.map((number) => (
                <Row key={number} gap="xs" align="center" wrap={false}>
                  <Icon icon={TelephoneIcon} size="xs" />
                  <Text as="span" size="sm" mono>
                    {number}
                  </Text>
                </Row>
              ))
            )}
            <Text size="xs" tone="subtle" title={agent.lastCall?.title}>
              {agent.lastCall === null ? "No calls yet" : `Last call ${agent.lastCall.label}`}
            </Text>
          </Stack>
          {agent.callsLast7Days === 0 ? null : (
            <Stack gap="xs" align="end">
              <Sparkline data={agent.dailyCalls} className="h-6 w-24" />
              <Text size="xs" tone="muted" title={`${agent.callCount} calls in total`}>
                {agent.callsLast7Days} {agent.callsLast7Days === 1 ? "call" : "calls"} this week
              </Text>
            </Stack>
          )}
        </Row>

        <Row gap="xs" align="center" justify="end" className="mt-auto">
          <AgentTestButton agentName={agent.name} />
          <AgentRowActions
            agentId={agent.id}
            agentName={agent.name}
            phoneNumbers={agent.rawPhoneNumbers}
            callCount={agent.callCount}
          />
        </Row>
      </Stack>
    </Card>
  );
}
