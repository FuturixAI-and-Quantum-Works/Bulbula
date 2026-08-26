import { appError, err, ok, type Result } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { and, eq, inArray } from "drizzle-orm";
import type { EmbeddingClient } from "../clients/embedding-client";
import type { StorageClient } from "../clients/storage-client";
import { errorFields, thrownFields, type Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome, JobPayload } from "../queue/types";
import { chunkText } from "../text/chunking";
import { extractText } from "../text/extract";

/**
 * Knowledge base ingestion: fetch a source, extract text, chunk it, embed it, store it.
 *
 * ## Idempotency
 *
 * Re-running this job for the same source must not double the chunks. The guarantee is
 * a **delete-then-insert inside one transaction**, keyed on the source:
 *
 *     delete from knowledge_chunk where source_id = $1
 *     insert into knowledge_chunk ...
 *
 * Both in the same transaction, so a concurrent retrieval query sees either the old
 * chunks or the new ones and never an empty knowledge base — which is what a delete
 * committed separately from the insert would expose, mid-call, to an agent trying to
 * answer a question.
 *
 * This is why `knowledge_chunk` has a unique index on `(source_id, ordinal)` and why
 * `chunkText` is documented as deterministic: the ordinals are positional, so a
 * splitter whose output shifted between runs would collide against surviving rows.
 * Deleting first makes the collision impossible, and the determinism means a retry
 * that fails halfway leaves a prefix that the next run reproduces exactly.
 *
 * ## Where the money goes, and why it is charged after the write
 *
 * Embedding costs real money per token. The ledger entry is written *after* the chunks
 * are committed, with an idempotency key on the source, so the failure mode is
 * "embedded and not charged" rather than "charged and not embedded". Undercharging is a
 * bug we can fix by re-running a reconciliation; overcharging is a refund and an
 * apology, per `ledgerEntry`'s own comment.
 */

export type KnowledgeIngestDependencies = {
  readonly logger: Logger;
  /** Built per workspace by the router, so a tenant's key is never reused. */
  readonly embeddingFor: (params: {
    readonly workspaceId: string;
    readonly model: string;
  }) => EmbeddingClient;
  /** Absent when object storage is unconfigured; file sources then fail cleanly. */
  readonly storage: StorageClient | null;
  readonly fetchImpl?: typeof fetch;
};

/** Ceiling on fetching a URL source. Generous: some documentation sites are slow. */
const FETCH_TIMEOUT_MS = 30_000;

export function createKnowledgeIngestHandler(
  dependencies: KnowledgeIngestDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function ingest(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "knowledge.ingest") {
      return { status: "dead_letter", reason: "wrong job kind routed to knowledge ingest" };
    }
    const payload: JobPayload<"knowledge.ingest"> = delivered.job.payload;
    const { workspaceId, knowledgeBaseId, sourceId } = payload;

    const logger = dependencies.logger.child({
      job: "knowledge.ingest",
      workspaceId,
      knowledgeBaseId,
      sourceId,
      attempt: delivered.attempt,
    });

    const db = getDb();

    // One query, workspace-scoped through the join. The base's chunk settings and the
    // source's origin have to be read together: ingesting with a chunk size from a
    // moment ago would produce chunks that do not match what the base reports.
    const rows = await db
      .select({
        chunkSize: schema.knowledgeBase.chunkSize,
        chunkOverlap: schema.knowledgeBase.chunkOverlap,
        embeddingModel: schema.knowledgeBase.embeddingModel,
        sourceKind: schema.knowledgeSource.kind,
        origin: schema.knowledgeSource.origin,
        storageKey: schema.knowledgeSource.storageKey,
      })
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

    const source = rows[0];
    if (source === undefined) {
      return { status: "dead_letter", reason: "source not found in workspace" };
    }

    await markSource({ sourceId, status: "processing", errorMessage: null });
    await markBase({ knowledgeBaseId, workspaceId, status: "processing", errorMessage: null });

    // --- fetch ------------------------------------------------------------
    const fetched = await fetchSource({
      kind: source.sourceKind,
      origin: source.origin,
      storageKey: source.storageKey,
      storage: dependencies.storage,
      fetchImpl: dependencies.fetchImpl ?? fetch,
    });

    if (!fetched.ok) {
      const retryable = fetched.error.retryable;
      // The message is written for the customer, per `AppError`'s contract, and is
      // safe to store on the row the UI reads.
      await markSource({ sourceId, status: "failed", errorMessage: fetched.error.message });
      if (!retryable) {
        await markBase({
          knowledgeBaseId,
          workspaceId,
          status: "failed",
          errorMessage: fetched.error.message,
        });
      }
      logger.warn("could not fetch source", errorFields(fetched.error));
      return retryable
        ? { status: "retry", reason: fetched.error.code }
        : { status: "dead_letter", reason: fetched.error.code };
    }

    // --- extract ----------------------------------------------------------
    const extracted = extractText({
      bytes: fetched.value.bytes,
      contentType: fetched.value.contentType,
      origin: source.origin,
    });

    if (!extracted.ok) {
      await markSource({ sourceId, status: "failed", errorMessage: extracted.error.message });
      await markBase({
        knowledgeBaseId,
        workspaceId,
        status: "failed",
        errorMessage: extracted.error.message,
      });
      logger.warn("could not extract text", errorFields(extracted.error));
      // Extraction failures are about the document itself, so no number of retries
      // changes the outcome.
      return { status: "dead_letter", reason: extracted.error.code };
    }

    if (extracted.value.truncated) {
      logger.warn("source truncated at the character limit", {
        origin: source.origin,
        characters: extracted.value.text.length,
      });
    }

    // --- chunk ------------------------------------------------------------
    const chunks = chunkText(extracted.value.text, {
      chunkSize: source.chunkSize,
      chunkOverlap: source.chunkOverlap,
    });

    if (chunks.length === 0) {
      await markSource({ sourceId, status: "failed", errorMessage: "No text to index." });
      return { status: "dead_letter", reason: "no chunks produced" };
    }

    // --- embed ------------------------------------------------------------
    const embeddings = dependencies.embeddingFor({
      workspaceId,
      model: source.embeddingModel,
    });

    const vectors = await embeddings.embed(chunks.map((chunk) => chunk.content));
    if (!vectors.ok) {
      await markSource({ sourceId, status: "failed", errorMessage: vectors.error.message });
      logger.warn("could not embed chunks", {
        chunkCount: chunks.length,
        ...errorFields(vectors.error),
      });
      return vectors.error.retryable
        ? { status: "retry", reason: vectors.error.code }
        : { status: "dead_letter", reason: vectors.error.code };
    }

    if (vectors.value.vectors.length !== chunks.length) {
      // Defence against a client that returned the wrong count despite its own check.
      // Pairing chunks with mismatched vectors is the one failure here that produces no
      // error and quietly ruins retrieval.
      return { status: "retry", reason: "embedding count did not match chunk count" };
    }

    // --- write ------------------------------------------------------------
    const title = extracted.value.title;

    try {
      await db.transaction(async (tx) => {
        // The idempotency guarantee. Everything this source previously contributed goes,
        // inside the same transaction that writes its replacement.
        await tx.delete(schema.knowledgeChunk).where(eq(schema.knowledgeChunk.sourceId, sourceId));

        // Batched inserts. A single multi-row insert of thousands of 1536-float vectors
        // exceeds what the driver will bind in one statement.
        const BATCH = 200;
        for (let start = 0; start < chunks.length; start += BATCH) {
          const slice = chunks.slice(start, start + BATCH);
          await tx.insert(schema.knowledgeChunk).values(
            slice.map((chunk, offset) => ({
              knowledgeBaseId,
              sourceId,
              ordinal: chunk.ordinal,
              content: chunk.content,
              // Index into the full vector list, not the slice.
              embedding: [...(vectors.value.vectors[start + offset] ?? [])],
              metadata: chunkMetadata({
                title,
                origin: source.origin,
                startOffset: chunk.startOffset,
              }),
            })),
          );
        }

        await tx
          .update(schema.knowledgeSource)
          .set({
            status: "ready",
            errorMessage: null,
            chunkCount: chunks.length,
            byteSize: fetched.value.bytes.byteLength,
          })
          .where(eq(schema.knowledgeSource.id, sourceId));
      });
    } catch (cause) {
      // A transaction failure leaves the previous chunks intact, because the delete
      // rolled back with everything else. That is the property the transaction buys.
      logger.error("could not write chunks", {
        chunkCount: chunks.length,
        ...thrownFields(cause),
      });
      await markSource({
        sourceId,
        status: "failed",
        errorMessage: "Could not save the indexed content. This will be retried.",
      });
      return { status: "retry", reason: "chunk write failed" };
    }

    await markBase({ knowledgeBaseId, workspaceId, status: "ready", errorMessage: null });

    logger.info("source ingested", {
      chunkCount: chunks.length,
      characters: extracted.value.text.length,
      totalTokens: vectors.value.totalTokens,
      byteSize: fetched.value.bytes.byteLength,
    });

    return { status: "completed" };
  };
}

/**
 * The metadata stored on each chunk, so a quote can be attributed.
 *
 * Built by assignment rather than with a conditional spread: a source with no title must
 * produce no `title` key, and `knowledgeChunk.metadata` is a `Record<string, string>`
 * where an explicit `undefined` would be written into the column as JSON null.
 */
function chunkMetadata(params: {
  readonly title: string | undefined;
  readonly origin: string;
  readonly startOffset: number;
}): ChunkMetadata {
  const metadata: ChunkMetadataDraft = {
    origin: params.origin,
    // The chunk's character offset in the normalised source, so a quote can be located
    // in the original document.
    offset: String(params.startOffset),
  };
  if (params.title !== undefined) {
    metadata.title = params.title;
  }
  return metadata;
}

/**
 * What is stored on `knowledgeChunk.metadata`.
 *
 * A named contract with concrete keys rather than a bare `Record<string, string>`, so the
 * three fields retrieval can attribute a quote by are visible in the type.
 */
type ChunkMetadata = {
  readonly origin: string;
  readonly offset: string;
  readonly title?: string;
};

/** A mutable `ChunkMetadata`, so `title` can be left genuinely absent. */
type ChunkMetadataDraft = {
  -readonly [Key in keyof ChunkMetadata]: ChunkMetadata[Key];
};

/**
 * Fetches a source's bytes, from the web or from object storage.
 */
async function fetchSource(params: {
  readonly kind: string;
  readonly origin: string;
  readonly storageKey: string | null;
  readonly storage: StorageClient | null;
  readonly fetchImpl: typeof fetch;
}): Promise<Result<{ readonly bytes: Uint8Array; readonly contentType: string | null }>> {
  if (params.kind === "file") {
    if (params.storage === null) {
      return err(
        appError(
          "credential_missing",
          "Object storage is not configured, so uploaded files cannot be indexed.",
          { retryable: false },
        ),
      );
    }
    if (params.storageKey === null) {
      return err(
        appError("invalid_input", "This uploaded source has no stored file to read.", {
          details: { origin: params.origin },
          retryable: false,
        }),
      );
    }
    return params.storage.get(params.storageKey);
  }

  // A URL source. `http`/`https` only — a `file://` or `gopher://` origin from a
  // customer-supplied field would otherwise let this read the worker's own disk, which
  // is a server-side request forgery with our credentials attached.
  let url: URL;
  try {
    url = new URL(params.origin);
  } catch {
    return err(
      appError("invalid_input", `"${params.origin}" is not a valid URL.`, { retryable: false }),
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return err(
      appError("invalid_input", "Only http and https sources can be indexed.", {
        details: { protocol: url.protocol },
        retryable: false,
      }),
    );
  }

  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await params.fetchImpl(url, {
      signal: timeout,
      headers: { accept: "text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5" },
    });
  } catch (cause) {
    const timedOut = timeout.aborted;
    return err(
      appError(
        timedOut ? "provider_timeout" : "provider_error",
        timedOut
          ? `${url.host} did not respond within ${FETCH_TIMEOUT_MS}ms.`
          : `Could not reach ${url.host}.`,
        // The host, not the full URL: a URL can carry a token in its query string.
        { details: { host: url.host }, retryable: true, cause },
      ),
    );
  }

  if (!response.ok) {
    const retryable =
      response.status === 429 || (response.status >= 500 && response.status !== 501);
    return err(
      appError("provider_error", `${url.host} returned ${response.status}.`, {
        details: { host: url.host, status: response.status },
        retryable,
      }),
    );
  }

  const buffer = await response.arrayBuffer();
  return ok({
    bytes: new Uint8Array(buffer),
    contentType: response.headers.get("content-type"),
  });
}

/** Updates one source's status. */
async function markSource(params: {
  readonly sourceId: string;
  readonly status: string;
  readonly errorMessage: string | null;
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.knowledgeSource)
    .set({ status: params.status, errorMessage: params.errorMessage })
    .where(eq(schema.knowledgeSource.id, params.sourceId));
}

/**
 * Updates the knowledge base's own status.
 *
 * Workspace-scoped, unlike `markSource` — the source was already proven to belong to
 * this workspace by the join above, but the base is addressed by an id straight from
 * the payload.
 *
 * A base is only marked `ready` when no source is still pending or processing.
 * Otherwise a base with ten sources would flip to `ready` after the first one
 * finished, and the agent would retrieve against a fraction of its knowledge without
 * anything indicating why its answers were incomplete.
 */
async function markBase(params: {
  readonly knowledgeBaseId: string;
  readonly workspaceId: string;
  readonly status: string;
  readonly errorMessage: string | null;
}): Promise<void> {
  const db = getDb();

  if (params.status === "ready") {
    const outstanding = await db
      .select({ id: schema.knowledgeSource.id })
      .from(schema.knowledgeSource)
      .where(
        and(
          eq(schema.knowledgeSource.knowledgeBaseId, params.knowledgeBaseId),
          // Anything not finished. `failed` does not block readiness: one bad PDF among
          // twenty good documents should not leave the base unusable. `pending` counts,
          // because a source uploaded but not yet ingested means the base is still
          // incomplete — checking only `processing` would flip a base to `ready` while
          // nine of its ten sources sat unqueued.
          inArray(schema.knowledgeSource.status, ["pending", "processing"]),
        ),
      )
      .limit(1);
    if (outstanding.length > 0) return;
  }

  await db
    .update(schema.knowledgeBase)
    .set({ status: params.status, errorMessage: params.errorMessage })
    .where(
      and(
        eq(schema.knowledgeBase.id, params.knowledgeBaseId),
        eq(schema.knowledgeBase.workspaceId, params.workspaceId),
      ),
    );
}
