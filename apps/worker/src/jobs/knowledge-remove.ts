import { parseKnowledgeBackend, type ExternalKnowledgeBackend } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import type { KnowledgeStore } from "@voxai/providers";
import { and, eq } from "drizzle-orm";
import { errorFields, type Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome, JobPayload } from "../queue/types";
import type { CredentialLookup } from "./knowledge-ingest";

/**
 * Removing a deleted source's text from the hosted store that holds it.
 *
 * Queued by the dashboard in the same transaction that deletes the source row, and only
 * for a base with a hosted backend: a built-in base's chunks go with the row by cascade.
 * The base is read again here anyway, so a job queued for a built-in base completes
 * without doing anything rather than failing.
 *
 * Idempotent because every adapter's `remove` succeeds for a document that is not there.
 */

export type KnowledgeRemoveDependencies = {
  readonly logger: Logger;
  readonly knowledgeStoreFor: (backend: ExternalKnowledgeBackend) => KnowledgeStore;
  readonly credentialFor: CredentialLookup;
};

export function createKnowledgeRemoveHandler(
  dependencies: KnowledgeRemoveDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function remove(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "knowledge.remove") {
      return { status: "dead_letter", reason: "wrong job kind routed to knowledge remove" };
    }
    const payload: JobPayload<"knowledge.remove"> = delivered.job.payload;
    const { workspaceId, knowledgeBaseId, sourceId } = payload;

    const logger = dependencies.logger.child({
      job: "knowledge.remove",
      workspaceId,
      knowledgeBaseId,
      sourceId,
      attempt: delivered.attempt,
    });

    const rows = await getDb()
      .select({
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
      .limit(1);

    const base = rows[0];
    if (base === undefined) {
      // With the base gone there is no backend to name the store, so nothing to remove from.
      return { status: "skipped", reason: "knowledge base not found in workspace" };
    }

    const backend = parseKnowledgeBackend(base);
    if (!backend.ok) {
      logger.warn("invalid knowledge backend", errorFields(backend.error));
      return { status: "dead_letter", reason: "invalid knowledge backend" };
    }
    if (backend.value.provider === "builtin") {
      return { status: "completed" };
    }

    const credentials = await dependencies.credentialFor({
      workspaceId,
      provider: backend.value.provider,
    });
    const removed = credentials.ok
      ? await dependencies.knowledgeStoreFor(backend.value).remove({
          credentials: credentials.value,
          knowledgeBaseId,
          documentId: sourceId,
        })
      : credentials;

    if (!removed.ok) {
      logger.warn("could not remove source from its knowledge backend", {
        backend: backend.value.provider,
        ...errorFields(removed.error),
      });
      return removed.error.retryable
        ? { status: "retry", reason: removed.error.code }
        : { status: "dead_letter", reason: removed.error.code };
    }

    logger.info("source removed from knowledge backend", { backend: backend.value.provider });
    return { status: "completed" };
  };
}
