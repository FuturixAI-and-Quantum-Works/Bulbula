import type { Metadata } from "next";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { PageBody, PageHeader } from "@voxai/ui";
import { findProvider, providerKindSchema } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { NewWorkspaceForm } from "../../../../components/NewWorkspaceForm";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { canonicalTimezone, timezoneOptions } from "../../../../lib/timezones";

export const metadata: Metadata = { title: "New workspace" };

/** How many names a choice lists before summing up the rest as "and 5 more". */
const PREVIEW_NAMES = 2;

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
  const activeAgents = and(
    eq(schema.agent.workspaceId, workspace.id),
    isNull(schema.agent.archivedAt),
  );
  const [connectionRows, agentCount, agentNames, knowledgeBaseCount, knowledgeBaseNames] =
    await Promise.all([
      db
        .select({
          provider: schema.providerCredential.provider,
          kind: schema.providerCredential.kind,
        })
        .from(schema.providerCredential)
        .where(eq(schema.providerCredential.workspaceId, workspace.id)),
      db.select({ total: count() }).from(schema.agent).where(activeAgents),
      db
        .select({ name: schema.agent.name })
        .from(schema.agent)
        .where(activeAgents)
        .orderBy(asc(schema.agent.name))
        .limit(PREVIEW_NAMES),
      db
        .select({ total: count() })
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.workspaceId, workspace.id)),
      db
        .select({ name: schema.knowledgeBase.name })
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.workspaceId, workspace.id))
        .orderBy(asc(schema.knowledgeBase.name))
        .limit(PREVIEW_NAMES),
    ]);

  // One credential per provider per workspace, so a row is a connection and the count is
  // exactly what the copy will report afterwards.
  const connectionNames = connectionRows.map(providerName).toSorted();

  return (
    <PageBody>
      <PageHeader
        title="New workspace"
        description="A workspace has its own agents, numbers, calls and members. You can switch between workspaces from the sidebar."
      />
      <NewWorkspaceForm
        currentWorkspaceName={workspace.name}
        timezone={timezone}
        timezones={timezoneOptions(timezone)}
        canCopy={canCopy}
        available={{
          connections: { count: connectionNames.length, names: connectionNames },
          agents: { count: agentCount[0]?.total ?? 0, names: agentNames.map((row) => row.name) },
          knowledgeBases: {
            count: knowledgeBaseCount[0]?.total ?? 0,
            names: knowledgeBaseNames.map((row) => row.name),
          },
        }}
      />
    </PageBody>
  );
}

/** The provider's display name, or its id for one the catalogue no longer lists. */
function providerName(row: { provider: string; kind: string }): string {
  const kind = providerKindSchema.safeParse(row.kind);
  return (kind.success ? findProvider(kind.data, row.provider)?.name : undefined) ?? row.provider;
}
