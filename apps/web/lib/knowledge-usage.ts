import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";

/**
 * Which agents use each knowledge base, for the "Agents using it" column.
 *
 * "Uses" means the agent's live version lists the base, which is what a call reads. A
 * draft has no live version and an archived agent takes no calls, so neither counts, for
 * the same reason `provider-usage.ts` leaves them out.
 */

export type KnowledgeAgent = { readonly id: string; readonly name: string };

type LiveAgent = KnowledgeAgent & { readonly knowledgeBaseIds: readonly string[] };

/** Groups agents under each base they list, in the order given. Pure, so it is testable. */
export function groupAgentsByKnowledgeBase(
  agents: readonly LiveAgent[],
): Map<string, readonly KnowledgeAgent[]> {
  const grouped = new Map<string, KnowledgeAgent[]>();
  for (const agent of agents) {
    // A list naming a base twice still counts the agent once.
    for (const baseId of new Set(agent.knowledgeBaseIds)) {
      const list = grouped.get(baseId) ?? [];
      list.push({ id: agent.id, name: agent.name });
      grouped.set(baseId, list);
    }
  }
  return grouped;
}

export async function getAgentsByKnowledgeBase(
  workspaceId: string,
): Promise<Map<string, readonly KnowledgeAgent[]>> {
  const live = await getDb()
    .select({
      id: schema.agent.id,
      name: schema.agent.name,
      config: schema.agentVersion.config,
    })
    .from(schema.agent)
    .innerJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
    .where(
      and(
        eq(schema.agent.workspaceId, workspaceId),
        isNull(schema.agent.archivedAt),
        isNotNull(schema.agent.currentVersion),
      ),
    )
    .orderBy(asc(schema.agent.name));

  return groupAgentsByKnowledgeBase(
    live.map((row) => ({
      id: row.id,
      name: row.name,
      knowledgeBaseIds: row.config.knowledgeBaseIds,
    })),
  );
}
