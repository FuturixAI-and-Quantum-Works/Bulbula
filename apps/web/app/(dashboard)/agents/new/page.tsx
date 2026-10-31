import type { Metadata } from "next";
import { listCredentials } from "@voxai/db";
import { PageBody } from "@voxai/ui";
import { AgentSetup } from "../../../../components/agent-setup/AgentSetup";
import {
  listKnowledgeBases,
  listMcpServerOptions,
  listPhoneNumbers,
  listTools,
} from "../../../../lib/agent-queries";
import { mcpRedirectUri } from "../../../../lib/mcp-oauth";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "New agent" };

/** Setting up a new agent. The flow, and the title that changes with each step, is `AgentSetup`. */
export default async function NewAgentPage() {
  const { workspace } = await requireWorkspace("/agents/new");
  const [credentials, numbers, mcpServers, tools, knowledgeBases] = await Promise.all([
    listCredentials({ workspaceId: workspace.id }),
    listPhoneNumbers(workspace.id),
    listMcpServerOptions(workspace.id),
    listTools(workspace.id),
    listKnowledgeBases(workspace.id),
  ]);

  return (
    <PageBody>
      <AgentSetup
        connectedProviders={credentials.map((credential) => credential.provider)}
        numbers={numbers}
        mcpServers={mcpServers}
        tools={tools}
        knowledgeBases={knowledgeBases}
        redirectUri={mcpRedirectUri()}
      />
    </PageBody>
  );
}
