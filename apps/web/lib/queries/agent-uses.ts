import { and, asc, eq, isNull } from "drizzle-orm";
import { agentConfigSchema, type AgentConfig } from "@voxai/core";
import { getDb, schema } from "@voxai/db";

/**
 * Every live agent in a workspace with its current config, to say which of them use web
 * search, a given custom tool or a given app.
 *
 * The config is parsed, so a version saved before a field existed reads as using none of
 * what that field names, rather than failing the page.
 */

export type AgentWithConfig = {
  readonly id: string;
  readonly name: string;
  readonly config: AgentConfig;
};

export async function listAgentsWithConfig(workspaceId: string): Promise<AgentWithConfig[]> {
  const rows = await getDb()
    .select({ id: schema.agent.id, name: schema.agent.name, config: schema.agentVersion.config })
    .from(schema.agent)
    .innerJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
    .where(and(eq(schema.agent.workspaceId, workspaceId), isNull(schema.agent.archivedAt)))
    .orderBy(asc(schema.agent.name));

  return rows.flatMap((row) => {
    const parsed = agentConfigSchema.safeParse(row.config);
    return parsed.success ? [{ id: row.id, name: row.name, config: parsed.data }] : [];
  });
}

/** The agents, by id and name, for which `uses` holds of their config. */
export function agentsUsing(
  agents: readonly AgentWithConfig[],
  uses: (config: AgentConfig) => boolean,
): { id: string; name: string }[] {
  return agents.filter((agent) => uses(agent.config)).map(({ id, name }) => ({ id, name }));
}
