import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { listCredentials } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader } from "@voxai/ui";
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
        description="Pick a starting point, check the voice, and create it. Everything here can be changed later."
        actions={
          <ButtonLink
            as={Link}
            href="/agents"
            variant="ghost"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All agents
          </ButtonLink>
        }
      />
      <AgentCreate connectedProviders={credentials.map((credential) => credential.provider)} />
    </PageBody>
  );
}
