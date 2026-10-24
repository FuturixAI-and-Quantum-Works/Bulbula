import type { Metadata } from "next";
import { and, count, eq, isNull } from "drizzle-orm";
import { Card, PageBody, PageHeader } from "@voxai/ui";
import { getDb, schema } from "@voxai/db";
import { NewWorkspaceForm } from "../../../../components/NewWorkspaceForm";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { canonicalTimezone, timezoneOptions } from "../../../../lib/timezones";

export const metadata: Metadata = { title: "New workspace" };

/**
 * Creating another workspace, reached from the switcher's "New workspace".
 *
 * Inside the dashboard rather than on onboarding, because it starts from a workspace the
 * user already has: the copy comes from the session's current one. The counts are only
 * for the labels; the action reads the rows itself and copies whatever exists then.
 */
export default async function NewWorkspacePage() {
  const { workspace } = await requireWorkspace("/workspaces/new");
  const canCopy = canAdminister(workspace.role);
  const timezone = canonicalTimezone(workspace.timezone);

  const db = getDb();
  const [connections, agents, knowledgeBases] = await Promise.all([
    db
      .select({ total: count() })
      .from(schema.providerCredential)
      .where(eq(schema.providerCredential.workspaceId, workspace.id)),
    db
      .select({ total: count() })
      .from(schema.agent)
      .where(and(eq(schema.agent.workspaceId, workspace.id), isNull(schema.agent.archivedAt))),
    db
      .select({ total: count() })
      .from(schema.knowledgeBase)
      .where(eq(schema.knowledgeBase.workspaceId, workspace.id)),
  ]);

  return (
    <PageBody className="max-w-2xl">
      <PageHeader
        title="New workspace"
        description="A workspace has its own agents, numbers, calls and members. You can switch between workspaces from the sidebar."
      />
      <Card padding="lg">
        <NewWorkspaceForm
          currentWorkspaceName={workspace.name}
          timezone={timezone}
          timezones={timezoneOptions(timezone)}
          canCopy={canCopy}
          available={{
            connections: connections[0]?.total ?? 0,
            agents: agents[0]?.total ?? 0,
            knowledgeBases: knowledgeBases[0]?.total ?? 0,
          }}
        />
      </Card>
    </PageBody>
  );
}
