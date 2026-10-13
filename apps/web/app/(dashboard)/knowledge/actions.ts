"use server";

import { revalidatePath } from "next/cache";
import { and, count, eq } from "drizzle-orm";
import { allProviders, embeddingConfigSchema, planEmbeddingChange } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { canAdminister, requireWorkspace } from "../../../lib/session";

/**
 * Knowledge base mutations.
 *
 * ## The honest limitation, stated once here
 *
 * **Nothing in the web app enqueues a worker job.** The queue is the Postgres `job`
 * table, but its job contract and enqueue logic live in the worker
 * (`apps/worker/src/queue/`), and the dashboard does not write to it — so a source
 * created here is written as `pending` and waits for the worker's scheduler to notice
 * it. Except the
 * scheduler reconciles campaigns, recordings, and rollups; it does **not** sweep for
 * unqueued knowledge sources. See `apps/worker/src/scheduling/tick.ts`.
 *
 * The consequence is real and the UI must not hide it: a source added through this
 * dashboard stays `pending` until something enqueues `knowledge.ingest` for it. Rather
 * than pretend otherwise with an optimistic "Indexing…" state, the surfaces say
 * "Queued" and explain that indexing runs in the worker. Fixing it properly means
 * either a scheduler step that reconciles pending sources — the same shape as the
 * recording reconciler, and the approach that fits this architecture — or an internal
 * enqueue endpoint on the worker. Both are a slice of their own, and inventing a
 * lifecycle here that the backend does not implement would be worse than the gap.
 *
 * ## File uploads
 *
 * A `file` source needs its bytes in object storage before the worker can read them,
 * and object storage is configured in the worker's environment rather than the web
 * app's — `S3_BUCKET` and friends are absent from `.env` entirely. So this action
 * accepts a URL source and refuses a file upload with an explanation, instead of
 * writing a row whose `storageKey` points nowhere. `knowledge-ingest.ts` already fails
 * such a row with "This uploaded source has no stored file to read", and producing that
 * deliberately would be a worse experience than declining up front.
 */

export type KnowledgeActionResult =
  { readonly status: "ok" } | { readonly status: "error"; readonly message: string };

export type CreateKnowledgeBaseResult =
  | { readonly status: "created"; readonly knowledgeBaseId: string }
  | { readonly status: "error"; readonly message: string };

/** Creates an empty knowledge base for sources to be added to. */
export async function createKnowledgeBase(input: {
  readonly name: string;
  readonly description?: string;
}): Promise<CreateKnowledgeBaseResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return {
      status: "error",
      message: "Only an owner or admin can create a knowledge base, because indexing costs money.",
    };
  }

  const name = input.name.trim();
  if (name === "") {
    return { status: "error", message: "Give the knowledge base a name." };
  }
  if (name.length > 200) {
    return { status: "error", message: "Use 200 characters or fewer." };
  }

  const db = getDb();

  // `knowledge_base_workspace_name_key` is unique on (workspace, name), so a duplicate
  // would throw. Checked first so the user gets a sentence rather than a constraint
  // violation.
  const existing = await db
    .select({ id: schema.knowledgeBase.id })
    .from(schema.knowledgeBase)
    .where(
      and(eq(schema.knowledgeBase.workspaceId, workspace.id), eq(schema.knowledgeBase.name, name)),
    )
    .limit(1);

  if (existing.length > 0) {
    return {
      status: "error",
      message: "This workspace already has a knowledge base with that name.",
    };
  }

  const description = input.description?.trim();

  const inserted = await db
    .insert(schema.knowledgeBase)
    .values({
      workspaceId: workspace.id,
      name,
      description: description === undefined || description === "" ? null : description,
    })
    .returning({ id: schema.knowledgeBase.id });

  const row = inserted[0];
  if (row === undefined) {
    return { status: "error", message: "The knowledge base was not created. Try again." };
  }

  revalidatePath("/knowledge");
  return { status: "created", knowledgeBaseId: row.id };
}

/**
 * Adds a URL source to a knowledge base.
 *
 * The row is written `pending`. See this file's header for why it does not start
 * indexing immediately, and why the UI says so rather than implying otherwise.
 */
export async function addUrlSource(input: {
  readonly knowledgeBaseId: string;
  readonly url: string;
}): Promise<KnowledgeActionResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can add a source." };
  }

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
    parsedUrl = new URL(input.url.trim());
  } catch {
    return { status: "error", message: "That is not a valid URL." };
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return { status: "error", message: "Only http and https pages can be indexed." };
  }

  const db = getDb();

  // Workspace-scoped, which is the ownership check: another tenant's base id is not
  // found rather than being written to.
  const baseRows = await db
    .select({ id: schema.knowledgeBase.id })
    .from(schema.knowledgeBase)
    .where(
      and(
        eq(schema.knowledgeBase.id, input.knowledgeBaseId),
        eq(schema.knowledgeBase.workspaceId, workspace.id),
      ),
    )
    .limit(1);

  if (baseRows.length === 0) {
    return { status: "error", message: "That knowledge base is not in this workspace." };
  }

  await db.insert(schema.knowledgeSource).values({
    knowledgeBaseId: input.knowledgeBaseId,
    kind: "url",
    origin: parsedUrl.toString(),
    status: "pending",
  });

  /*
    The base goes back to `pending` too, when it was `ready`.

    A base with a new unindexed source is not fully searchable, and leaving it `ready`
    would tell the user the agent can quote from something it cannot see. `markBase` in
    the ingester takes the same position from the other direction: a base is only `ready`
    when no source is still pending or processing.
  */
  await db
    .update(schema.knowledgeBase)
    .set({ status: "pending", errorMessage: null })
    .where(
      and(
        eq(schema.knowledgeBase.id, input.knowledgeBaseId),
        eq(schema.knowledgeBase.workspaceId, workspace.id),
        eq(schema.knowledgeBase.status, "ready"),
      ),
    );

  revalidatePath(`/knowledge/${input.knowledgeBaseId}`);
  revalidatePath("/knowledge");
  return { status: "ok" };
}

export type UpdateEmbeddingSettingsResult =
  | { readonly status: "saved"; readonly isReindexing: boolean }
  | { readonly status: "unchanged" }
  /** The change would delete indexed passages; resubmit with `confirmReembed` to go ahead. */
  | { readonly status: "confirmation_required"; readonly chunkCount: number }
  | { readonly status: "error"; readonly message: string };

/**
 * Changes where and how a knowledge base is embedded.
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
export async function updateEmbeddingSettings(input: {
  readonly knowledgeBaseId: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly dimensions: number;
  readonly credentialProvider: string | null;
  readonly confirmReembed: boolean;
}): Promise<UpdateEmbeddingSettingsResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return {
      status: "error",
      message:
        "Only an owner or admin can change embedding settings, because re-indexing costs money.",
    };
  }

  const parsed = embeddingConfigSchema.safeParse({
    baseUrl: input.baseUrl,
    model: input.model,
    dimensions: input.dimensions,
    credentialProvider: input.credentialProvider,
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the settings." };
  }
  const next = parsed.data;

  if (
    next.credentialProvider !== null &&
    !embeddingCredentialProviders.has(next.credentialProvider)
  ) {
    return { status: "error", message: "Choose a connected provider that has an API key." };
  }

  const db = getDb();

  return db.transaction(async (tx) => {
    // Locked for the length of the save, so two admins saving at once cannot both
    // read the old settings and each decide differently whether to clear the chunks.
    const baseRows = await tx
      .select({
        baseUrl: schema.knowledgeBase.embeddingBaseUrl,
        model: schema.knowledgeBase.embeddingModel,
        dimensions: schema.knowledgeBase.embeddingDimensions,
        credentialProvider: schema.knowledgeBase.embeddingCredentialProvider,
      })
      .from(schema.knowledgeBase)
      .where(
        and(
          eq(schema.knowledgeBase.id, input.knowledgeBaseId),
          eq(schema.knowledgeBase.workspaceId, workspace.id),
        ),
      )
      .for("update");

    const current = baseRows[0];
    if (current === undefined) {
      return { status: "error", message: "That knowledge base is not in this workspace." } as const;
    }

    const chunkRows = await tx
      .select({ chunkCount: count() })
      .from(schema.knowledgeChunk)
      .where(eq(schema.knowledgeChunk.knowledgeBaseId, input.knowledgeBaseId));

    const plan = planEmbeddingChange({
      current,
      next,
      chunkCount: chunkRows[0]?.chunkCount ?? 0,
      confirmReembed: input.confirmReembed,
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
        .where(eq(schema.knowledgeBase.id, input.knowledgeBaseId));
      revalidatePath(`/knowledge/${input.knowledgeBaseId}`);
      return { status: "saved", isReindexing: false } as const;
    }

    // `reembed`. The sources go back to `pending` and wait for the worker, with the
    // same limitation `addUrlSource` has: see this file's header.
    const sources = await tx
      .update(schema.knowledgeSource)
      .set({ status: "pending", errorMessage: null, chunkCount: 0 })
      .where(eq(schema.knowledgeSource.knowledgeBaseId, input.knowledgeBaseId))
      .returning({ id: schema.knowledgeSource.id });

    await tx
      .update(schema.knowledgeBase)
      // A base with sources is no longer searchable until they are indexed again. One
      // with none keeps its status, since there is nothing to wait for.
      .set(sources.length > 0 ? { ...settings, status: "pending", errorMessage: null } : settings)
      .where(eq(schema.knowledgeBase.id, input.knowledgeBaseId));

    await tx
      .delete(schema.knowledgeChunk)
      .where(eq(schema.knowledgeChunk.knowledgeBaseId, input.knowledgeBaseId));

    revalidatePath(`/knowledge/${input.knowledgeBaseId}`);
    revalidatePath("/knowledge");
    return { status: "saved", isReindexing: sources.length > 0 } as const;
  });
}

/**
 * Providers whose stored credential can authenticate an embeddings request: every
 * catalogued provider with an `apiKey` field, since that is the field the worker reads.
 */
const embeddingCredentialProviders = new Set(
  allProviders
    .filter((provider) => provider.credentials.some((field) => field.key === "apiKey"))
    .map((provider) => provider.id),
);

/**
 * Removes a source and the chunks it contributed.
 *
 * The chunks go by cascade — `knowledge_chunk.sourceId` is declared
 * `onDelete: "cascade"` — which is what makes this safe: a source removed without its
 * chunks would leave the agent still quoting from a document the user believes is gone.
 */
export async function deleteSource(input: {
  readonly knowledgeBaseId: string;
  readonly sourceId: string;
}): Promise<KnowledgeActionResult> {
  const { workspace } = await requireWorkspace();

  if (!canAdminister(workspace.role)) {
    return { status: "error", message: "Only an owner or admin can remove a source." };
  }

  const db = getDb();

  /*
    Ownership proved through the join rather than by two queries.

    The source is addressed by an id from the client, so the delete has to be predicated
    on a base that belongs to this workspace — otherwise a crafted source id would
    delete another tenant's document.
  */
  const owned = await db
    .select({ id: schema.knowledgeSource.id })
    .from(schema.knowledgeSource)
    .innerJoin(
      schema.knowledgeBase,
      eq(schema.knowledgeBase.id, schema.knowledgeSource.knowledgeBaseId),
    )
    .where(
      and(
        eq(schema.knowledgeSource.id, input.sourceId),
        eq(schema.knowledgeSource.knowledgeBaseId, input.knowledgeBaseId),
        eq(schema.knowledgeBase.workspaceId, workspace.id),
      ),
    )
    .limit(1);

  if (owned.length === 0) {
    return { status: "error", message: "That source is not in this workspace." };
  }

  await db.delete(schema.knowledgeSource).where(eq(schema.knowledgeSource.id, input.sourceId));

  revalidatePath(`/knowledge/${input.knowledgeBaseId}`);
  revalidatePath("/knowledge");
  return { status: "ok" };
}
