import { campaignRunKey, jobKinds } from "@voxai/core";
import { getCredential } from "@voxai/db";
import { knowledgeStoreFor, llmFor } from "@voxai/providers";
import { createEmbeddingClient } from "./clients/embedding-client";
import { createEngineClient } from "./clients/engine-client";
import { createStorageClient, type StorageClient } from "./clients/storage-client";
import { hasStorageConfig, type WorkerEnv } from "./config/env";
import { createCallAnalyzeHandler } from "./jobs/call-analyze";
import { createCallPlaceHandler } from "./jobs/call-place";
import { createCampaignRunner } from "./jobs/campaign-runner";
import { createKnowledgeIngestHandler } from "./jobs/knowledge-ingest";
import { createKnowledgeRemoveHandler } from "./jobs/knowledge-remove";
import { createRecordingFetchHandler } from "./jobs/recording-fetch";
import { createUsageRollupHandler } from "./jobs/usage-rollup";
import { createWebhookDeliverHandler } from "./jobs/webhook-deliver";
import { errorFields, type Logger } from "./observability/logger";
import type { EnqueueOptions, JobQueue } from "./queue/types";

/**
 * A mutable `EnqueueOptions` under construction, so `runAt` can be left genuinely absent.
 *
 * Same pattern as `AppErrorDraft` in `@voxai/core`'s `result.ts`.
 */
type EnqueueOptionsDraft = {
  -readonly [Key in keyof EnqueueOptions]: EnqueueOptions[Key];
};

/**
 * Wiring the handlers to the queue.
 *
 * One place where every job kind is registered, so `jobKinds` and the set of
 * registered handlers can be checked against each other at startup rather than
 * discovered to disagree when a job dead-letters with "no handler registered".
 */

export type RouterDependencies = {
  readonly env: WorkerEnv;
  readonly queue: JobQueue;
  readonly logger: Logger;
  readonly now?: () => Date;
};

/**
 * What wiring the handlers produced.
 *
 * Named rather than an inline object literal so the return type is a contract a caller
 * can refer to, which is what the `no-known-value-widening` rule is asking for.
 */
export type RegisteredHandlers = {
  /** Null when object storage is unconfigured or unusable. */
  readonly storage: StorageClient | null;
};

/**
 * Registers every handler and verifies none is missing.
 *
 * Returns the storage client it built, or null, so the caller can report the
 * capability in its startup line — the difference between a worker that can store
 * recordings and one that cannot is worth seeing in a log rather than inferring from
 * dead letters an hour later.
 */
export function registerHandlers(dependencies: RouterDependencies): RegisteredHandlers {
  const { env, queue, logger } = dependencies;
  const now = dependencies.now ?? (() => new Date());

  // Whether the jobs that fetch a tenant-supplied URL may reach private networks.
  const outbound = { allowsPrivateNetworks: env.OUTBOUND_ALLOW_PRIVATE_NETWORKS };

  const engine = createEngineClient({
    baseUrl: env.ENGINE_INTERNAL_URL,
    token: env.ENGINE_INTERNAL_TOKEN,
  });

  // Built once at startup rather than per job: the S3 client holds connection state
  // worth reusing, and a failure here is a configuration problem that should surface
  // now rather than on the first recording.
  let storage: StorageClient | null = null;
  if (hasStorageConfig(env)) {
    const built = createStorageClient(env);
    if (built.ok) {
      storage = built.value;
    } else {
      logger.error("object storage is configured but unusable", errorFields(built.error));
    }
  }

  queue.register(
    "campaign.run",
    createCampaignRunner({
      engine,
      logger,
      now,
      // Self-requeue. Keyed the same way the scheduler keys it, so a runner asking for
      // another pass and a tick noticing the same campaign collapse into one job
      // rather than two racing walks over the same contact list.
      requeue: async ({ workspaceId, campaignId, runAt }) => {
        // Assigned rather than spread conditionally, so an immediate requeue carries no
        // `runAt` key at all — which `exactOptionalPropertyTypes` distinguishes from one
        // holding `undefined`.
        const options: EnqueueOptionsDraft = { idempotencyKey: campaignRunKey(campaignId) };
        if (runAt !== undefined) {
          options.runAt = runAt;
        }
        await queue.enqueue(
          { kind: "campaign.run", payload: { workspaceId, campaignId } },
          options,
        );
      },
    }),
  );

  queue.register(
    "knowledge.ingest",
    createKnowledgeIngestHandler({
      logger,
      storage,
      outbound,
      // A client per workspace, so one tenant's key is never used to embed another
      // tenant's documents. Constructed per job rather than cached across them, which
      // is what makes that guarantee structural.
      embeddingFor: ({ workspaceId, config }) => createEmbeddingClient({ workspaceId, config }),
      knowledgeStoreFor,
      credentialFor: getCredential,
    }),
  );

  queue.register(
    "knowledge.remove",
    createKnowledgeRemoveHandler({ logger, knowledgeStoreFor, credentialFor: getCredential }),
  );

  queue.register("recording.fetch", createRecordingFetchHandler({ logger, storage, outbound }));

  queue.register(
    "webhook.deliver",
    createWebhookDeliverHandler({
      logger,
      signingSecret: env.WEBHOOK_SIGNING_SECRET,
      now,
      outbound,
    }),
  );

  queue.register("usage.rollup", createUsageRollupHandler({ logger }));

  queue.register(
    "call.analyze",
    createCallAnalyzeHandler({ logger, llmFor, credentialFor: getCredential, now }),
  );

  queue.register("call.place", createCallPlaceHandler({ engine, logger, now }));

  // Every kind in `jobKinds` must have a handler. The check is cheap and catches the
  // one mistake this file exists to prevent: adding a kind to the union and forgetting
  // to register it, which typechecks perfectly and dead-letters every such job.
  const registered = new Set([
    "campaign.run",
    "knowledge.ingest",
    "knowledge.remove",
    "recording.fetch",
    "webhook.deliver",
    "usage.rollup",
    "call.analyze",
    "call.place",
  ]);
  const missing = jobKinds.filter((kind) => !registered.has(kind));
  if (missing.length > 0) {
    throw new Error(`No handler registered for job kinds: ${missing.join(", ")}`);
  }

  return { storage };
}
