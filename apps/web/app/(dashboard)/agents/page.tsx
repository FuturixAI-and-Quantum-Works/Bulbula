import type { Metadata } from "next";
import Link from "next/link";
import { Robot01Icon, TelephoneIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
} from "@voxai/ui";
import { AgentListActions } from "../../../components/AgentListActions";
import { AgentRowActions } from "../../../components/AgentRowActions";
import { listAgents } from "../../../lib/agent-queries";
import { absoluteTime, relativeTime } from "../../../lib/format-time";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Agents" };

/**
 * The agent list.
 *
 * An agent is the central object in the product: it holds the prompt, the voice,
 * the model, the tools it can call, and the number it answers on. Everything else
 * either configures one or records what one did.
 *
 * A server component, so the query runs on the server and the page arrives
 * rendered. Only the two action clusters are client code, which is why they are
 * separate components rather than this page carrying `"use client"` and dragging
 * three database queries into the browser.
 *
 * A real `<table>` rather than a list of cards. The screen's job is comparing
 * values down a column — which agents are live, which has the busiest number — and
 * a table is what gives a screen reader the column header with each cell plus row
 * and column navigation. A div grid looks the same and provides none of it.
 */
export default async function AgentsPage() {
  const { workspace } = await requireWorkspace("/agents");
  const agents = await listAgents(workspace.id);

  return (
    <PageBody>
      <PageHeader
        title="Agents"
        description="Each agent has its own prompt, voice, and phone number, and can be tested before it takes a real call."
        actions={<AgentListActions />}
      />

      <Card padding="none" elevation="flat">
        {agents.length === 0 ? (
          <EmptyState
            icon={<Icon icon={Robot01Icon} size="display" />}
            title="No agents yet"
            description="An agent is the thing that answers or places a call. Create one to choose its voice, write what it should say, and give it a number."
            action={<AgentListActions>Create your first agent</AgentListActions>}
          />
        ) : (
          <Table caption="Agents in this workspace">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Number</TableHeaderCell>
                <TableHeaderCell align="end">Calls</TableHeaderCell>
                <TableHeaderCell>Last call</TableHeaderCell>
                <TableHeaderCell>Edited</TableHeaderCell>
                {/*
                  A name for assistive technology rather than a visible label: a
                  column of menu buttons needs no title, but an empty `th`
                  announces as nothing at all.
                */}
                <TableHeaderCell labelHidden>Actions</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {agents.map((agent) => (
                <TableRow key={agent.id} interactive>
                  <TableCell>
                    <Stack gap="xs">
                      {/*
                        The link is on the name rather than the row. A row-wide
                        click target cannot contain the actions menu without one
                        swallowing the other's clicks, and a real anchor is what
                        makes the agent middle-clickable and copyable.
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
                    </Stack>
                  </TableCell>

                  <TableCell nowrap>
                    {/*
                      Live versus draft, from `currentVersion` rather than from a
                      status column, because that is what actually decides whether
                      a call can start: the engine pins a version at setup, and a
                      null one has nothing to pin.
                    */}
                    {agent.currentVersion === null ? (
                      <Badge tone="neutral">Draft</Badge>
                    ) : (
                      <Badge tone="success">Live · v{agent.currentVersion}</Badge>
                    )}
                  </TableCell>

                  <TableCell nowrap>
                    {agent.phoneNumber === null ? (
                      <Text size="xs" tone="subtle">
                        Not bound
                      </Text>
                    ) : (
                      <Row gap="xs" align="center" wrap={false}>
                        <Icon icon={TelephoneIcon} size="xs" />
                        <Text as="span" size="sm" mono>
                          {agent.phoneNumber}
                        </Text>
                      </Row>
                    )}
                  </TableCell>

                  <TableCell align="end" tabular nowrap>
                    {agent.callCount}
                  </TableCell>

                  <TableCell nowrap>
                    {agent.lastCallAt === null ? (
                      <Text size="xs" tone="subtle">
                        Never
                      </Text>
                    ) : (
                      // The relative time is what a scan wants; the exact moment is
                      // what correlating a call with a complaint needs. Both, via
                      // the title attribute.
                      <Text as="span" size="sm" title={absoluteTime(agent.lastCallAt)}>
                        {relativeTime(agent.lastCallAt)}
                      </Text>
                    )}
                  </TableCell>

                  <TableCell nowrap>
                    <Text as="span" size="sm" tone="muted" title={absoluteTime(agent.updatedAt)}>
                      {relativeTime(agent.updatedAt)}
                    </Text>
                  </TableCell>

                  <TableCell align="end">
                    <AgentRowActions
                      agentId={agent.id}
                      agentName={agent.name}
                      phoneNumber={agent.phoneNumber}
                      callCount={agent.callCount}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </PageBody>
  );
}
