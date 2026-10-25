import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { knowledgeIngestKey, ok, type AgentConfig, type Result, type Tool } from "@voxai/core";
import { copyCredentials, enqueueJob, schema, type DatabaseExecutor } from "@voxai/db";

/**
 * Setting up a new workspace from the one the user is already in.
 *
 * Provider connections always come across, since they are the setup a new workspace
 * cannot work without. Agents and knowledge bases come across only when asked for.
 * Everything copied becomes a new row owned by the new workspace, so the two workspaces
 * are independent from then on: editing an agent, a knowledge base, or a key in one never
 * touches the other.
 *
 * What never comes across: phone numbers, because a number answers for one workspace
 * only; calls, campaigns, and usage, because they are history rather than setup; and
 * members, because a new workspace starts with only its creator.
 *
 * Every function trusts the workspace ids it is given. Authorising them is the caller's
 * job, which is why nothing here may be exported from a `"use server"` file. Run it inside
 * the transaction that creates the target workspace, so a failure leaves no half-copied
 * workspace behind.
 */

export type WorkspaceCopyOptions = {
  readonly includeAgents: boolean;
  readonly includeKnowledgeBases: boolean;
};

export type WorkspaceCopySummary = {
  readonly credentials: number;
  /** Providers whose key could not be decrypted, so they have to be connected again. */
  readonly unreadableProviders: readonly string[];
  readonly knowledgeBases: number;
  /** Sources queued to be indexed again in the new workspace rather than copied with their passages. */
  readonly reindexingSources: number;
  readonly agents: number;
  readonly tools: number;
};

export async function copyWorkspaceSetup(
  db: DatabaseExecutor,
  params: {
    readonly fromWorkspaceId: string;
    readonly toWorkspaceId: string;
    readonly userId: string;
    readonly options: WorkspaceCopyOptions;
  },
): Promise<Result<WorkspaceCopySummary>> {
  const { fromWorkspaceId, toWorkspaceId, userId, options } = params;

  const credentials = await copyCredentials(db, { fromWorkspaceId, toWorkspaceId });
  if (!credentials.ok) return credentials;

  const knowledge = options.includeKnowledgeBases
    ? await copyKnowledgeBases(db, { fromWorkspaceId, toWorkspaceId })
    : { copiedIds: new Map<string, string>(), reindexingSources: 0 };

  let tools = 0;
  let agents = 0;
  if (options.includeAgents) {
    const toolIds = await copyTools(db, {
      fromWorkspaceId,
      toWorkspaceId,
      credentialIds: credentials.value.copiedIds,
    });
    tools = toolIds.size;
    agents = await copyAgents(db, {
      fromWorkspaceId,
      toWorkspaceId,
      userId,
      knowledgeBaseIds: knowledge.copiedIds,
      toolIds,
    });
  }

  return ok({
    credentials: credentials.value.copiedIds.size,
    unreadableProviders: credentials.value.unreadableProviders,
    knowledgeBases: knowledge.copiedIds.size,
    reindexingSources: knowledge.reindexingSources,
    agents,
    tools,
  });
}

/**
 * Copies every knowledge base, its sources, and where possible its indexed passages.
 *
 * A built-in base's passages are copied row for row inside Postgres, vectors included,
 * so the copy is searchable at once and nothing is embedded or paid for twice. The
 * embedding settings come across unchanged, which is what makes that safe: the vectors
 * were made by the model the copied base names.
 *
 * A source that cannot be copied that way is queued to be indexed again instead:
 *
 * - One still waiting or indexing, whose passages are incomplete.
 * - Every source of a hosted base. Its passages live in the provider's store under the
 *   base's own id (`knowledgeScope`), so a new base starts with an empty store and has to
 *   be filled again. That uses the provider connection copied just before this.
 *
 * Copied sources keep their `storageKey`. Nothing deletes an uploaded file when its
 * source goes, so two sources sharing one is safe, and re-indexing a file source needs it.
 */
async function copyKnowledgeBases(
  db: DatabaseExecutor,
  params: { readonly fromWorkspaceId: string; readonly toWorkspaceId: string },
): Promise<{
  readonly copiedIds: ReadonlyMap<string, string>;
  readonly reindexingSources: number;
}> {
  const { fromWorkspaceId, toWorkspaceId } = params;

  const bases = await db
    .select({
      id: schema.knowledgeBase.id,
      name: schema.knowledgeBase.name,
      description: schema.knowledgeBase.description,
      status: schema.knowledgeBase.status,
      errorMessage: schema.knowledgeBase.errorMessage,
      chunkSize: schema.knowledgeBase.chunkSize,
      chunkOverlap: schema.knowledgeBase.chunkOverlap,
      embeddingBaseUrl: schema.knowledgeBase.embeddingBaseUrl,
      embeddingModel: schema.knowledgeBase.embeddingModel,
      embeddingDimensions: schema.knowledgeBase.embeddingDimensions,
      embeddingCredentialProvider: schema.knowledgeBase.embeddingCredentialProvider,
      backend: schema.knowledgeBase.backend,
      backendSettings: schema.knowledgeBase.backendSettings,
      topK: schema.knowledgeBase.topK,
    })
    .from(schema.knowledgeBase)
    .where(eq(schema.knowledgeBase.workspaceId, fromWorkspaceId));

  const copiedIds = new Map<string, string>();
  let reindexingSources = 0;

  for (const { id: sourceBaseId, ...base } of bases) {
    // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
    const [created] = await db
      .insert(schema.knowledgeBase)
      .values({ ...base, workspaceId: toWorkspaceId })
      .returning({ id: schema.knowledgeBase.id });
    if (created === undefined) {
      throw new Error(`Knowledge base copy returned no row for base ${sourceBaseId}`);
    }
    copiedIds.set(sourceBaseId, created.id);

    // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
    const sources = await db
      .select({
        id: schema.knowledgeSource.id,
        kind: schema.knowledgeSource.kind,
        origin: schema.knowledgeSource.origin,
        storageKey: schema.knowledgeSource.storageKey,
        mimeType: schema.knowledgeSource.mimeType,
        byteSize: schema.knowledgeSource.byteSize,
        status: schema.knowledgeSource.status,
        errorMessage: schema.knowledgeSource.errorMessage,
        chunkCount: schema.knowledgeSource.chunkCount,
      })
      .from(schema.knowledgeSource)
      .where(eq(schema.knowledgeSource.knowledgeBaseId, sourceBaseId));

    let baseReindexing = 0;
    for (const { id: sourceId, status, errorMessage, chunkCount, ...source } of sources) {
      const isSettled = status === "ready" || status === "failed";
      const keepsPassages = base.backend === "builtin" && isSettled;

      // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
      const [copiedSource] = await db
        .insert(schema.knowledgeSource)
        .values({
          ...source,
          knowledgeBaseId: created.id,
          status: keepsPassages ? status : "pending",
          errorMessage: keepsPassages ? errorMessage : null,
          chunkCount: keepsPassages ? chunkCount : 0,
        })
        .returning({ id: schema.knowledgeSource.id });
      if (copiedSource === undefined) {
        throw new Error(`Knowledge source copy returned no row for source ${sourceId}`);
      }

      if (keepsPassages) {
        /*
          Raw SQL so the vectors go from row to row inside Postgres rather than through
          this process, where each is 1536 floats parsed and serialised again. The casts
          are needed because a bound parameter in a select list has no type to infer.
        */
        // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
        await db.execute(sql`
          insert into knowledge_chunk (knowledge_base_id, source_id, ordinal, content, embedding, metadata)
          select ${created.id}::uuid, ${copiedSource.id}::uuid, ordinal, content, embedding, metadata
          from knowledge_chunk
          where source_id = ${sourceId}::uuid
        `);
      } else {
        // Queued in this transaction, as adding a source is: see `knowledge-mutations.ts`.
        // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
        await enqueueJob(
          db,
          {
            kind: "knowledge.ingest",
            payload: {
              workspaceId: toWorkspaceId,
              knowledgeBaseId: created.id,
              sourceId: copiedSource.id,
            },
          },
          { idempotencyKey: knowledgeIngestKey(copiedSource.id) },
        );
        baseReindexing += 1;
      }
    }

    if (baseReindexing > 0) {
      // Not searchable until those sources are indexed, as `addWorkspaceUrlSource` explains.
      // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
      await db
        .update(schema.knowledgeBase)
        .set({ status: "pending", errorMessage: null })
        .where(eq(schema.knowledgeBase.id, created.id));
    }
    reindexingSources += baseReindexing;
  }

  return { copiedIds, reindexingSources };
}

/**
 * Copies the workspace's tools, which copied agents refer to by id.
 *
 * A tool's definition carries its own id and workspace id, and an HTTP tool may name the
 * credential it authenticates with, so all three are rewritten to the new workspace's
 * rows. A credential that was not copied, because it would not decrypt, is dropped from
 * the tool rather than left pointing into the old workspace.
 */
async function copyTools(
  db: DatabaseExecutor,
  params: {
    readonly fromWorkspaceId: string;
    readonly toWorkspaceId: string;
    readonly credentialIds: ReadonlyMap<string, string>;
  },
): Promise<ReadonlyMap<string, string>> {
  const { fromWorkspaceId, toWorkspaceId, credentialIds } = params;

  const tools = await db
    .select({
      id: schema.tool.id,
      name: schema.tool.name,
      description: schema.tool.description,
      kind: schema.tool.kind,
      definition: schema.tool.definition,
      credentialId: schema.tool.credentialId,
      enabled: schema.tool.enabled,
      // The secret header is copied as stored: it is encrypted under the install's
      // master key, which both workspaces share, so the copy decrypts it as it is.
      secretHeaderName: schema.tool.secretHeaderName,
      secretCiphertext: schema.tool.secretCiphertext,
      secretIv: schema.tool.secretIv,
      secretAuthTag: schema.tool.secretAuthTag,
      secretWrappedDataKey: schema.tool.secretWrappedDataKey,
      secretKeyVersion: schema.tool.secretKeyVersion,
      secretDisplayHint: schema.tool.secretDisplayHint,
    })
    .from(schema.tool)
    .where(eq(schema.tool.workspaceId, fromWorkspaceId));

  const copiedIds = new Map<string, string>();
  for (const { id: sourceToolId, definition, credentialId, ...tool } of tools) {
    // Chosen here rather than by the column default, because the definition carries it too.
    const id = randomUUID();
    // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
    await db.insert(schema.tool).values({
      ...tool,
      id,
      workspaceId: toWorkspaceId,
      definition: rehomeToolDefinition(definition, {
        id,
        workspaceId: toWorkspaceId,
        credentialIds,
      }),
      credentialId: credentialId === null ? null : (credentialIds.get(credentialId) ?? null),
    });
    copiedIds.set(sourceToolId, id);
  }
  return copiedIds;
}

/** A tool definition with its ids pointed at the copy. Exported for its tests. */
export function rehomeToolDefinition(
  definition: Tool,
  target: {
    readonly id: string;
    readonly workspaceId: string;
    readonly credentialIds: ReadonlyMap<string, string>;
  },
): Tool {
  const rehomed = { ...definition, id: target.id, workspaceId: target.workspaceId };
  if (rehomed.kind !== "http" || rehomed.http.credentialId === undefined) {
    return rehomed;
  }
  const { credentialId, ...http } = rehomed.http;
  const copiedCredentialId = target.credentialIds.get(credentialId);
  return {
    ...rehomed,
    http: copiedCredentialId === undefined ? http : { ...http, credentialId: copiedCredentialId },
  };
}

/**
 * Copies every agent that is not archived, each with its live configuration as version 1.
 *
 * The same rules as duplicating an agent within a workspace (`duplicateWorkspaceAgent`):
 * no history, because version numbers are per agent and a copied history would claim
 * edits that never happened to this one, and a draft copies as a draft. Archived agents
 * stay behind, since their only purpose is explaining old calls in the old workspace.
 *
 * The configuration's knowledge base and tool ids are remapped to the copies. A knowledge
 * base that was not copied is dropped from the agent rather than left pointing into the
 * old workspace, where the engine would find nothing for it.
 */
async function copyAgents(
  db: DatabaseExecutor,
  params: {
    readonly fromWorkspaceId: string;
    readonly toWorkspaceId: string;
    readonly userId: string;
    readonly knowledgeBaseIds: ReadonlyMap<string, string>;
    readonly toolIds: ReadonlyMap<string, string>;
  },
): Promise<number> {
  const { fromWorkspaceId, toWorkspaceId, userId } = params;

  const agents = await db
    .select({
      id: schema.agent.id,
      name: schema.agent.name,
      description: schema.agent.description,
      config: schema.agentVersion.config,
      systemPrompt: schema.agentVersion.systemPrompt,
      localizedPrompts: schema.agentVersion.localizedPrompts,
    })
    .from(schema.agent)
    // A left join on the live version, so a draft still comes back, with no snapshot.
    .leftJoin(
      schema.agentVersion,
      and(
        eq(schema.agentVersion.agentId, schema.agent.id),
        eq(schema.agentVersion.version, schema.agent.currentVersion),
      ),
    )
    .where(and(eq(schema.agent.workspaceId, fromWorkspaceId), isNull(schema.agent.archivedAt)));

  for (const agent of agents) {
    const snapshot =
      agent.config === null || agent.systemPrompt === null
        ? null
        : { config: agent.config, systemPrompt: agent.systemPrompt };

    // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
    const [created] = await db
      .insert(schema.agent)
      .values({
        workspaceId: toWorkspaceId,
        name: agent.name,
        description: agent.description,
        // A copy with a version is immediately callable; a copy of a draft is not.
        currentVersion: snapshot === null ? null : 1,
        createdBy: userId,
      })
      .returning({ id: schema.agent.id });
    if (created === undefined) {
      throw new Error(`Agent copy returned no row for agent ${agent.id}`);
    }

    if (snapshot !== null) {
      // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
      await db.insert(schema.agentVersion).values({
        agentId: created.id,
        workspaceId: toWorkspaceId,
        version: 1,
        config: remapAgentConfig(snapshot.config, params),
        systemPrompt: snapshot.systemPrompt,
        localizedPrompts: agent.localizedPrompts,
        changeNote: "Copied from another workspace",
        createdBy: userId,
      });
    }
  }

  return agents.length;
}

/** An agent config with its knowledge base and tool ids pointed at the copies. Exported for its tests. */
export function remapAgentConfig(
  config: AgentConfig,
  ids: {
    readonly knowledgeBaseIds: ReadonlyMap<string, string>;
    readonly toolIds: ReadonlyMap<string, string>;
  },
): AgentConfig {
  return {
    ...config,
    knowledgeBaseIds: remapIds(config.knowledgeBaseIds, ids.knowledgeBaseIds),
    toolIds: remapIds(config.toolIds, ids.toolIds),
  };
}

/** Each id's copy, leaving out any id that has none. */
function remapIds(from: readonly string[], copies: ReadonlyMap<string, string>): string[] {
  return from.flatMap((id) => {
    const copied = copies.get(id);
    return copied === undefined ? [] : [copied];
  });
}
