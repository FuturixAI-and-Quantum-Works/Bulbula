import type { Metadata } from "next";
import { listCredentials } from "@voxai/db";
import { PageBody, PageHeader } from "@voxai/ui";
import { AgentCreate } from "../../../../components/agent-create/AgentCreate";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "New agent" };

/** Creating an agent: one page, from a starting point to a voice that can take a call. */
export default async function NewAgentPage() {
  const { workspace } = await requireWorkspace("/agents/new");
  const credentials = await listCredentials({ workspaceId: workspace.id });

  return (
    <PageBody>
      <PageHeader
        title="New agent"
        description="Everything here can be changed later."
      />
      <AgentCreate connectedProviders={credentials.map((credential) => credential.provider)} />
    </PageBody>
  );
}
