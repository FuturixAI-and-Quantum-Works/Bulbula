import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { AgentConfig, ProviderKind } from "@voxai/core";
import { getDb, schema } from "@voxai/db";

/**
 * Which agents and knowledge bases lean on each provider, for the Connections page.
 *
 * "Used by" means the agent's live version names the provider, which is what a call
 * will use. A draft has no live version and an archived agent takes no calls, so
 * neither counts: telling someone a key is needed by an agent that cannot run would
 * make disconnecting it look riskier than it is.
 */

/** The four slots of an agent config that name a provider, keyed by the kind they use. */
type ConfiguredProviders = {
  readonly transcriber: Pick<AgentConfig["transcriber"], "provider">;
  readonly llm: Pick<AgentConfig["llm"], "provider">;
  readonly synthesizer: Pick<AgentConfig["synthesizer"], "provider">;
  readonly telephonyProvider: AgentConfig["telephonyProvider"];
};

/** The key `ProviderUsage.agentCounts` is looked up by. */
export function usageKey(kind: ProviderKind, providerId: string): string {
  return `${kind}:${providerId}`;
}

export type ProviderUsage = {
  /** Live agents naming each provider, keyed by `usageKey`. Absent means none. */
  readonly agentCounts: ReadonlyMap<string, number>;
  /** Knowledge bases embedding with each provider's key, keyed by provider id. */
  readonly knowledgeBaseCounts: ReadonlyMap<string, number>;
};

/**
 * Counts one agent per slot it names.
 *
 * Pure, so the counting rule can be tested without a database. An agent using one
 * provider for two slots of the same kind is impossible, but one using OpenAI for the
 * model and for the voice counts once under each kind, which is what the page shows:
 * a row per kind.
 */
export function tallyAgentUsage(configs: readonly ConfiguredProviders[]): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (kind: ProviderKind, providerId: string): void => {
    const key = usageKey(kind, providerId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };

  for (const config of configs) {
    add("stt", config.transcriber.provider);
    add("llm", config.llm.provider);
    add("tts", config.synthesizer.provider);
    add("telephony", config.telephonyProvider);
  }
  return counts;
}

export async function getProviderUsage(workspaceId: string): Promise<ProviderUsage> {
  const db = getDb();

  // The live version of each non-archived agent: the row the engine reads at call
  // setup, so the page and a call agree about what is in use.
  const live = await db
    .select({ config: schema.agentVersion.config })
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
    );

  const bases = await db
    .select({ provider: schema.knowledgeBase.embeddingCredentialProvider })
    .from(schema.knowledgeBase)
    .where(eq(schema.knowledgeBase.workspaceId, workspaceId));

  const knowledgeBaseCounts = new Map<string, number>();
  for (const base of bases) {
    if (base.provider === null) continue;
    knowledgeBaseCounts.set(base.provider, (knowledgeBaseCounts.get(base.provider) ?? 0) + 1);
  }

  return {
    agentCounts: tallyAgentUsage(live.map((row) => row.config)),
    knowledgeBaseCounts,
  };
}
