import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { findProvider } from "@voxai/core";
import { listCredentials } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader, Row, Stack, Text } from "@voxai/ui";
import { AgentBuilder } from "../../../../components/agent-builder/AgentBuilder";
import { draftFromAgent } from "../../../../components/agent-builder/draft";
import {
  getAgentDetail,
  listAgentVersions,
  listKnowledgeBases,
  listMcpServerOptions,
  listPhoneNumbers,
  listTools,
} from "../../../../lib/agent-queries";
import { mcpRedirectUri } from "../../../../lib/mcp-oauth";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Agent" };

/**
 * The agent builder.
 *
 * The ownership check is the load-bearing part of this file. `agentId` arrives from
 * the URL, which is user input, and a query that fetches by id alone happily
 * returns another workspace's agent — including its prompt and its phone number.
 * Every query below scopes by the workspace in its own `where`, so `getAgentDetail`
 * returns null for another workspace's agent, and `notFound()` rather than a
 * "forbidden" page is the right response: telling someone the id exists but is not
 * theirs confirms another workspace has it.
 */
export default async function AgentBuilderPage({ params }: PageProps<"/agents/[agentId]">) {
  const { agentId } = await params;
  const { workspace } = await requireWorkspace(`/agents/${agentId}`);

  const [agent, versions, tools, knowledgeBases, numbers, credentials, mcpServers] =
    await Promise.all([
      getAgentDetail(workspace.id, agentId),
      listAgentVersions(workspace.id, agentId),
      listTools(workspace.id),
      listKnowledgeBases(workspace.id),
      listPhoneNumbers(workspace.id),
      // Metadata only, never the secret: the builder needs to know which providers are
      // connected so a select can say so, and nothing more.
      listCredentials({ workspaceId: workspace.id }),
      listMcpServerOptions(workspace.id),
    ]);

  // Null for an agent that is missing, archived, or in another workspace: all 404.
  if (agent === null) {
    notFound();
  }

  // The number side of the binding, because that is what routes an inbound call.
  const inboundNumber = numbers.find((number) => number.inboundAgentId === agentId);
  const inboundPhoneNumberId = inboundNumber?.id ?? null;
  const carrier =
    agent.live === null
      ? null
      : (findProvider("telephony", agent.live.config.telephonyProvider)?.name ??
        agent.live.config.telephonyProvider);
  // One line a business user reads first: is it working, and where does it pick up.
  const summary =
    agent.live === null
      ? "A draft. Save it once and it can take calls."
      : [
          "Live",
          inboundNumber === undefined ? "places calls" : `answers ${inboundNumber.e164}`,
          carrier === null ? null : `on ${carrier}`,
        ]
          .filter((part) => part !== null)
          .join(" · ");

  return (
    <PageBody>
      <Stack gap="lg">
        {/*
          A way back to the list, above the title rather than beside it. A detail
          page reached from a list needs one, and the browser's back button is not a
          substitute when the page was opened from a link elsewhere.
        */}
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/agents"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All agents
          </ButtonLink>
        </Row>

        <PageHeader eyebrow="Agent" title={agent.name} description={summary} />
      </Stack>

      <AgentBuilder
        agentId={agentId}
        agentName={agent.name}
        connectedProviders={credentials.map((credential) => credential.provider)}
        initialDraft={draftFromAgent(agent)}
        liveVersion={agent.live?.version ?? null}
        versions={versions}
        tools={tools}
        knowledgeBases={knowledgeBases}
        mcpServers={mcpServers}
        numbers={numbers}
        initialInboundPhoneNumberId={inboundPhoneNumberId}
        appRedirectUri={mcpRedirectUri()}
      />

      {/*
        The id, shown rather than hidden. It is what an API call and a support
        conversation both need, and a builder that keeps it secret makes the user
        dig it out of the URL bar.
      */}
      <Text size="xs" tone="subtle" mono>
        {agentId}
      </Text>
    </PageBody>
  );
}
