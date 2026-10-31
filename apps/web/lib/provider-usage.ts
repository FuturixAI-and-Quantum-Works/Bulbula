import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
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

/** The key both maps in `ProviderUsage` are looked up by. */
export function usageKey(kind: ProviderKind, providerId: string): string {
  return `${kind}:${providerId}`;
}

export type ProviderUsage = {
  /** Live agents naming each provider, keyed by `usageKey`. Absent means none. */
  readonly agentCounts: ReadonlyMap<string, number>;
  /** The same agents by name, in the order given, for "Used by Clinic reception and 2 more". */
  readonly agentNames: ReadonlyMap<string, readonly string[]>;
  /**
   * Knowledge bases leaning on each provider, keyed by `usageKey`: under `llm` for the
   * key a built-in base embeds with, under `knowledge` for the store a hosted base lives in.
   */
  readonly knowledgeBaseCounts: ReadonlyMap<string, number>;
};

type KnowledgeBaseProviders = {
  readonly backend: string;
  readonly embeddingCredentialProvider: string | null;
};

/**
 * Counts each knowledge base once, against the provider it cannot work without. A hosted
 * base's embedding columns are leftovers it never reads, so they do not count: they
 * would make disconnecting an unused key look like it breaks something.
 */
export function tallyKnowledgeBaseUsage(
  bases: readonly KnowledgeBaseProviders[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const base of bases) {
    const key =
      base.backend !== "builtin"
        ? usageKey("knowledge", base.backend)
        : base.embeddingCredentialProvider === null
          ? null
          : usageKey("llm", base.embeddingCredentialProvider);
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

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

/**
 * Names the agents under each provider they use, one name per slot, in the order given.
 * The counterpart of `tallyAgentUsage`, so a count and its names always agree.
 */
export function tallyAgentNames(
  agents: readonly { readonly name: string; readonly config: ConfiguredProviders }[],
): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const add = (kind: ProviderKind, providerId: string, name: string): void => {
    const key = usageKey(kind, providerId);
    const list = names.get(key) ?? [];
    list.push(name);
    names.set(key, list);
  };

  for (const { name, config } of agents) {
    add("stt", config.transcriber.provider, name);
    add("llm", config.llm.provider, name);
    add("tts", config.synthesizer.provider, name);
    add("telephony", config.telephonyProvider, name);
  }
  return names;
}

export async function getProviderUsage(workspaceId: string): Promise<ProviderUsage> {
  const db = getDb();

  // The live version of each non-archived agent: the row the engine reads at call
  // setup, so the page and a call agree about what is in use.
  const live = await db
    .select({ name: schema.agent.name, config: schema.agentVersion.config })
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

  const bases = await db
    .select({
      backend: schema.knowledgeBase.backend,
      embeddingCredentialProvider: schema.knowledgeBase.embeddingCredentialProvider,
    })
    .from(schema.knowledgeBase)
    .where(eq(schema.knowledgeBase.workspaceId, workspaceId));

  return {
    agentCounts: tallyAgentUsage(live.map((row) => row.config)),
    agentNames: tallyAgentNames(live),
    knowledgeBaseCounts: tallyKnowledgeBaseUsage(bases),
  };
}
