import { Suspense } from "react";
import type { Metadata } from "next";
import { Robot01Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Card, EmptyState, Icon, PageBody, PageHeader } from "@voxai/ui";
import { listCredentials } from "@voxai/db";
import Link from "next/link";
import { AgentList } from "../../../components/AgentList";
import { AgentListActions } from "../../../components/AgentListActions";
import { AgentListSkeleton } from "../../../components/AgentListSkeleton";
import { toAgentListItem } from "../../../lib/agent-list";
import { listAgents } from "../../../lib/agent-queries";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Agents" };

/**
 * The agent list.
 *
 * An agent is the central object in the product: it holds the prompt, the voice,
 * the model, the tools it can call, and the number it answers on. Everything else
 * either configures one or records what one did.
 *
 * A server component, so the queries run on the server and the page arrives
 * rendered. The header paints at once and the list streams in behind a Suspense
 * boundary, so a slow query shows the page's shape instead of a blank screen.
 * Search and sort are client code in `AgentList`, over rows loaded here.
 *
 * What blocks a draft is decided here, from the saved configuration and the
 * workspace's connected providers, so it is never a flag that can go stale.
 */
export default function AgentsPage() {
  return (
    <PageBody>
      <PageHeader
        title="Agents"
        description="Each agent has its own prompt, voice, and phone number. A draft shows what it still needs before it can take a call."
        actions={<AgentListActions />}
      />
      <Suspense fallback={<AgentListSkeleton />}>
        <AgentListContent />
      </Suspense>
    </PageBody>
  );
}

async function AgentListContent() {
  const { workspace } = await requireWorkspace("/agents");
  const [agents, credentials] = await Promise.all([
    listAgents(workspace.id, { timeZone: workspace.timezone }),
    listCredentials({ workspaceId: workspace.id }),
  ]);

  if (agents.length === 0) {
    return (
      <Card padding="none">
        <EmptyState
          icon={<Icon icon={Robot01Icon} size="display" />}
          title="No agents yet"
          description="An agent answers or places your calls. Create one, pick its voice and write what it should say, then connect your providers and attach a number."
          action={
            <>
              <AgentListActions>Create your first agent</AgentListActions>
              {credentials.length === 0 ? (
                <ButtonLink as={Link} href="/settings/providers" variant="secondary">
                  Connect providers
                </ButtonLink>
              ) : null}
            </>
          }
        />
      </Card>
    );
  }

  return <AgentList agents={agents.map((agent) => toAgentListItem(agent, credentials))} />;
}
