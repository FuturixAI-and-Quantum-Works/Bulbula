import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listCredentials } from "@voxai/db";
import { PageBody } from "@voxai/ui";
import { AgentEditor } from "../../../../components/agent-builder/AgentEditor";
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
 * The agent editor.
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
  const inboundPhoneNumberId =
    numbers.find((number) => number.inboundAgentId === agentId)?.id ?? null;

  return (
    <PageBody>
      {/*
        The title, whether the agent is working, and where it picks up are drawn by the editor,
        from the draft being edited. The way back to the list is the breadcrumb in the shell's
        header, which every page has.
      */}
      <AgentEditor
        agentId={agentId}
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
    </PageBody>
  );
}
