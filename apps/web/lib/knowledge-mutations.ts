import { and, count, eq } from "drizzle-orm";
import {
  allProviders,
  knowledgeBackendColumns,
  knowledgeIngestKey,
  knowledgeRemoveKey,
  parseKnowledgeBackend,
  planEmbeddingChange,
  type EmbeddingConfig,
  type KnowledgeBackend,
} from "@voxai/core";
import { enqueueJob, isUniqueViolation, schema, type DatabaseExecutor } from "@voxai/db";
import type { ActionResult } from "./action-result";
import {
  canAuthenticateEmbeddings,
  knowledgeBackendName,
  usesEmbeddingSettings,
} from "./knowledge-backends";

/**
 * Knowledge base mutations.
 *
 * A source written here is queued for indexing (`knowledge.ingest`) in the same
 * transaction that writes it, so it never waits on a job that was never queued. The
 * worker's scheduler also re-queues any source still `pending`, which covers a job lost
 * to a bug. Until the worker picks it up the UI says "Waiting to index" rather than
 * faking progress.
 *
 * Only URL sources are accepted. A `file` source needs its bytes in object storage, which
 * only the worker's environment configures, so a row written here would point nowhere.
 *
 * Every function trusts the `workspaceId` it is given and scopes every query by it.
 * Authorising that id is the caller's job, which is why nothing here may be exported
 * from a `"use server"` file. Revalidation is the caller's job too.
 */

type KnowledgeBaseScope = { readonly workspaceId: string; readonly knowledgeBaseId: string };

export type KnowledgeMutationResult = ActionResult<{ readonly status: "ok" }>;

/**
 * Creates an empty knowledge base for sources to be added to.
 *
 * A plain insert, with `knowledge_base_workspace_name_key` deciding whether the name is
 * free. Looking the name up first would let two concurrent creates both pass the check
 * and the second fail on the index as a server error.
 *
 * A hosted backend is refused until its provider is connected, so the first source added
 * is not dead-lettered for want of a credential. Disconnecting later is still possible;
 * the worker reports that per source.
 */
export async function createWorkspaceKnowledgeBase(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly name: string;
    readonly description: string | undefined;
    readonly backend: KnowledgeBackend;
  },
): Promise<ActionResult<{ readonly status: "created"; readonly knowledgeBaseId: string }>> {
  const { workspaceId, backend } = params;

  const name = params.name.trim();
  if (name === "") {
    return { status: "error", message: "Give the knowledge base a name." };
  }
  if (name.length > 200) {
    return { status: "error", message: "Use 200 characters or fewer." };
  }

  const description = params.description?.trim();

  if (backend.provider !== "builtin") {
    const credentialRows = await db
      .select({ id: schema.providerCredential.id })
      .from(schema.providerCredential)
      .where(
        and(
          eq(schema.providerCredential.workspaceId, workspaceId),
          eq(schema.providerCredential.provider, backend.provider),
        ),
      )
      .limit(1);
    if (credentialRows.length === 0) {
      return {
        status: "error",
        message: `Connect ${knowledgeBackendName(backend)} on the Connections page first.`,
      };
    }
  }

  try {
    const inserted = await db
      .insert(schema.knowledgeBase)
      .values({
        workspaceId,
        name,
        description: description === undefined || description === "" ? null : description,
        ...knowledgeBackendColumns(backend),
      })
      .returning({ id: schema.knowledgeBase.id });

    const row = inserted[0];
    if (row === undefined) {
      return { status: "error", message: "The knowledge base was not created. Try again." };
    }
    return { status: "created", knowledgeBaseId: row.id };
  } catch (cause) {
    if (isUniqueViolation(cause, "knowledge_base_workspace_name_key")) {
      return {
        status: "error",
        message: "This workspace already has a knowledge base with that name.",
      };
    }
    throw new Error(`Failed to create knowledge base in workspace ${workspaceId}`, { cause });
  }
}

/**
 * Adds a URL source to a knowledge base in the workspace and queues it for indexing.
 *
 * One transaction: the source row, the base going back to `pending` when it was `ready`,
 * and the `knowledge.ingest` job. Either all three commit or none do, so a source is
 * never left waiting on a job that was never queued.
 */
export async function addWorkspaceUrlSource(
  db: DatabaseExecutor,
  params: KnowledgeBaseScope & { readonly url: string },
): Promise<KnowledgeMutationResult> {
  const { workspaceId, knowledgeBaseId } = params;

  /*
    `http` and `https` only, validated here as well as in the worker.

    The worker's own check is the one that protects it — a `file://` or `gopher://`
    origin from a customer-supplied field would let the ingester read the worker's own
    disk, which is a server-side request forgery with our credentials attached. Checking
    here too means the user is told at the point they can fix it, rather than the row
    failing hours later.
  */
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(params.url.trim());
  } catch {
    return { status: "error", message: "That isn't a valid web address." };
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return { status: "error", message: "Only http and https pages can be added." };
  }

  return db.transaction(async (tx): Promise<KnowledgeMutationResult> => {
    // Workspace-scoped, which is the ownership check: another tenant's base id is not
    // found rather than being written to.
    const baseRows = await tx
      .select({ id: schema.knowledgeBase.id })
      .from(schema.knowledgeBase)
      .where(
        and(
          eq(schema.knowledgeBase.id, knowledgeBaseId),
          eq(schema.knowledgeBase.workspaceId, workspaceId),
        ),
      )
      .limit(1);

    if (baseRows.length === 0) {
      return { status: "error", message: "That knowledge base is not in this workspace." };
    }

    const [source] = await tx
      .insert(schema.knowledgeSource)
      .values({
        knowledgeBaseId,
        kind: "url",
        origin: parsedUrl.toString(),
        status: "pending",
      })
      .returning({ id: schema.knowledgeSource.id });
    if (source === undefined) {
      throw new Error(`Knowledge source insert returned no row for base ${knowledgeBaseId}`);
    }

    /*
      The base goes back to `pending` too, when it was `ready`.

      A base with a new unindexed source is not fully searchable, and leaving it `ready`
      would tell the user the agent can quote from something it cannot see. `markBase` in
      the ingester takes the same position from the other direction: a base is only `ready`
      when no source is still pending or processing.
    */
    await tx
      .update(schema.knowledgeBase)
      .set({ status: "pending", errorMessage: null })
      .where(
        and(
          eq(schema.knowledgeBase.id, knowledgeBaseId),
          eq(schema.knowledgeBase.workspaceId, workspaceId),
          eq(schema.knowledgeBase.status, "ready"),
        ),
      );

    await enqueueJob(
      tx,
      { kind: "knowledge.ingest", payload: { workspaceId, knowledgeBaseId, sourceId: source.id } },
      { idempotencyKey: knowledgeIngestKey(source.id) },
    );

    return { status: "ok" };
  });
}

export type UpdateEmbeddingSettingsResult = ActionResult<
  | { readonly status: "saved"; readonly isReindexing: boolean }
  | { readonly status: "unchanged" }
  /** The change would delete indexed passages; resubmit with `confirmReembed` to go ahead. */
  | { readonly status: "confirmation_required"; readonly chunkCount: number }
>;

const embeddingCredentialProviders = new Set(
  allProviders.filter(canAuthenticateEmbeddings).map((provider) => provider.id),
);

/**
 * Changes where and how a knowledge base is embedded, from settings
 * `embeddingConfigSchema` already parsed.
 *
 * A change of model, width, or endpoint invalidates every stored vector, so it never
 * happens as a side effect: with passages already indexed, the first save returns
 * `confirmation_required` and nothing is written. Once confirmed, the settings, the
 * chunk deletion, and the sources going back to `pending` commit together, so the base
 * is never left holding vectors from the old model under the new model's name. A change
 * of credential alone keeps the vectors.
 *
 * The `knowledge_base` row is locked `for update` before anything is deleted,
 * deliberately: the ingester locks the same row `for share` before writing chunks, and
 * that conflict is what makes the two transactions serialise, so an ingest that embedded
 * with the old model cannot write after this save. See the guard in `knowledge-ingest.ts`.
 */
export async function updateWorkspaceEmbeddingSettings(
  db: DatabaseExecutor,
  params: KnowledgeBaseScope & {
    readonly next: EmbeddingConfig;
    readonly confirmReembed: boolean;
  },
): Promise<UpdateEmbeddingSettingsResult> {
  const { workspaceId, knowledgeBaseId, next } = params;

  if (
    next.credentialProvider !== null &&
    !embeddingCredentialProviders.has(next.credentialProvider)
  ) {
    return { status: "error", message: "Choose a connected provider that has an API key." };
  }

  return db.transaction(async (tx) => {
    // Locked for the length of the save, so two admins saving at once cannot both
    // read the old settings and each decide differently whether to clear the chunks.
    const baseRows = await tx
      .select({
        baseUrl: schema.knowledgeBase.embeddingBaseUrl,
        model: schema.knowledgeBase.embeddingModel,
        dimensions: schema.knowledgeBase.embeddingDimensions,
        credentialProvider: schema.knowledgeBase.embeddingCredentialProvider,
        backend: schema.knowledgeBase.backend,
        backendSettings: schema.knowledgeBase.backendSettings,
      })
      .from(schema.knowledgeBase)
      .where(
        and(
          eq(schema.knowledgeBase.id, knowledgeBaseId),
          eq(schema.knowledgeBase.workspaceId, workspaceId),
        ),
      )
      .for("update");

    const row = baseRows[0];
    if (row === undefined) {
      return { status: "error", message: "That knowledge base is not in this workspace." } as const;
    }
    const { backend, backendSettings, ...current } = row;
    const parsedBackend = parseKnowledgeBackend({ backend, backendSettings });
    if (!parsedBackend.ok) {
      return { status: "error", message: parsedBackend.error.message } as const;
    }
    if (!usesEmbeddingSettings(parsedBackend.value)) {
      return {
        status: "error",
        message: `${knowledgeBackendName(parsedBackend.value)} embeds this knowledge base with its own model.`,
      } as const;
    }

    const chunkRows = await tx
      .select({ chunkCount: count() })
      .from(schema.knowledgeChunk)
      .where(eq(schema.knowledgeChunk.knowledgeBaseId, knowledgeBaseId));

    const plan = planEmbeddingChange({
      current,
      next,
      chunkCount: chunkRows[0]?.chunkCount ?? 0,
      confirmReembed: params.confirmReembed,
    });

    if (plan.kind === "unchanged") return { status: "unchanged" } as const;
    if (plan.kind === "confirmation_required") {
      return { status: "confirmation_required", chunkCount: plan.chunkCount } as const;
    }

    const settings = {
      embeddingBaseUrl: next.baseUrl,
      embeddingModel: next.model,
      embeddingDimensions: next.dimensions,
      embeddingCredentialProvider: next.credentialProvider,
    };

    if (plan.kind === "update") {
      await tx
        .update(schema.knowledgeBase)
        .set(settings)
        .where(eq(schema.knowledgeBase.id, knowledgeBaseId));
      return { status: "saved", isReindexing: false } as const;
    }

    // `reembed`. The sources go back to `pending` and are queued for indexing again in
    // this transaction, as adding a source is: see this file's header.
    const sources = await tx
      .update(schema.knowledgeSource)
      .set({ status: "pending", errorMessage: null, chunkCount: 0 })
      .where(eq(schema.knowledgeSource.knowledgeBaseId, knowledgeBaseId))
      .returning({ id: schema.knowledgeSource.id });

    // The key deduplicates against a live job. If an ingest for a source is still
    // running, the enqueue returns that job, which then hits the ingester's "embedding
    // settings changed during ingest" guard and retries with the new model.
    for (const source of sources) {
      await enqueueJob(
        tx,
        {
          kind: "knowledge.ingest",
          payload: { workspaceId, knowledgeBaseId, sourceId: source.id },
        },
        { idempotencyKey: knowledgeIngestKey(source.id) },
      );
    }

    await tx
      .update(schema.knowledgeBase)
      // A base with sources is no longer searchable until they are indexed again. One
      // with none keeps its status, since there is nothing to wait for.
      .set(sources.length > 0 ? { ...settings, status: "pending", errorMessage: null } : settings)
      .where(eq(schema.knowledgeBase.id, knowledgeBaseId));

    await tx
      .delete(schema.knowledgeChunk)
      .where(eq(schema.knowledgeChunk.knowledgeBaseId, knowledgeBaseId));

    return { status: "saved", isReindexing: sources.length > 0 } as const;
  });
}

/**
 * Removes a source and the chunks it contributed.
 *
 * The chunks go by cascade — `knowledge_chunk.sourceId` is declared
 * `onDelete: "cascade"` — which is what makes this safe: a source removed without its
 * chunks would leave the agent still quoting from a document the user believes is gone.
 *
 * A hosted backend holds its own copy, which no cascade reaches, so a `knowledge.remove`
 * job is queued in the same transaction as the delete.
 */
export async function deleteWorkspaceSource(
  db: DatabaseExecutor,
  params: KnowledgeBaseScope & { readonly sourceId: string },
): Promise<KnowledgeMutationResult> {
  const { workspaceId, knowledgeBaseId, sourceId } = params;

  return db.transaction(async (tx): Promise<KnowledgeMutationResult> => {
    /*
      Ownership proved through the join rather than by two queries.

      The source is addressed by an id from the client, so the delete has to be
      predicated on a base that belongs to this workspace — otherwise a crafted source id
      would delete another tenant's document.
    */
    const owned = await tx
      .select({ backend: schema.knowledgeBase.backend })
      .from(schema.knowledgeSource)
      .innerJoin(
        schema.knowledgeBase,
        eq(schema.knowledgeBase.id, schema.knowledgeSource.knowledgeBaseId),
      )
      .where(
        and(
          eq(schema.knowledgeSource.id, sourceId),
          eq(schema.knowledgeSource.knowledgeBaseId, knowledgeBaseId),
          eq(schema.knowledgeBase.workspaceId, workspaceId),
        ),
      )
      .limit(1);

    const row = owned[0];
    if (row === undefined) {
      return { status: "error", message: "That source is not in this workspace." };
    }

    await tx.delete(schema.knowledgeSource).where(eq(schema.knowledgeSource.id, sourceId));

    // Keyed on the backend column alone, not its parsed settings: a base whose settings
    // no longer parse still had its copy stored somewhere, and the worker reports that.
    if (row.backend !== "builtin") {
      await enqueueJob(
        tx,
        { kind: "knowledge.remove", payload: { workspaceId, knowledgeBaseId, sourceId } },
        { idempotencyKey: knowledgeRemoveKey(sourceId) },
      );
    }

    return { status: "ok" };
  });
}
