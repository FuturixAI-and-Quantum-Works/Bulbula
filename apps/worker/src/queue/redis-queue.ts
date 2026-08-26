import { createLogger, type Logger } from "../observability/logger";
import { MemoryJobQueue } from "./memory-queue";
import type { JobQueue } from "./types";

/**
 * Choosing the queue backend at startup.
 *
 * ## Why there is no Redis driver imported here
 *
 * `queue/types.ts` explains why Redis is the right backend for this service and
 * commits to it. This file is where that backend would be constructed — and it
 * constructs the in-process one instead, deliberately, with the reason stated rather
 * than hidden:
 *
 * **A Redis-backed queue that has never once connected to Redis is not an
 * implementation, it is a guess.** There is no Redis in this environment and none
 * can be started (no `redis-server`, no running Docker daemon). Writing several
 * hundred lines against BullMQ's API — deduplication windows, `WorkerOptions`,
 * delayed-set semantics, the exact shape of a `failed` callback — and shipping it
 * unexecuted would produce code that typechecks, reads convincingly, and fails on
 * first contact with the broker in a way nobody discovers until a campaign is live.
 * The honest artefact is the seam plus a loud refusal.
 *
 * So: the interface in `types.ts` is real, the semantics are implemented and tested
 * in `memory-queue.ts`, and this function is the one place a real backend gets wired
 * in. What that costs today is stated in the report rather than papered over.
 *
 * ## What the in-process queue means in production
 *
 * It is not merely a test double — it is a working queue with one property that
 * differs and matters: **jobs live in this process's memory, so a restart loses
 * whatever was pending.** That is survivable here, and only because of a decision
 * made elsewhere: every job in this service is reconstructible from database state,
 * and the five-minute scheduler is the reconciler that rebuilds them. A lost
 * `campaign.run` is re-enqueued on the next tick from the campaign's own pending
 * contacts; a lost `recording.fetch` is re-enqueued from a call with a
 * `recordingUrl` and no `recordingStorageKey`.
 *
 * The exception is `webhook.deliver`, which has no such reconciler, so a restart can
 * drop a delivery. `createJobQueue` warns about exactly that when it falls back.
 */

export type QueueBackend = "redis" | "memory";

export type CreateQueueOptions = {
  /** From `REDIS_URL`. Absent selects the in-process backend. */
  readonly redisUrl?: string | undefined;
  readonly logger: Logger;
  /**
   * Whether an absent `REDIS_URL` is fatal.
   *
   * True in production: `render.yaml` wires `REDIS_URL` from the key value service,
   * so its absence there means a broken blueprint, and starting anyway would run a
   * queue whose durability guarantees nobody signed up for. False locally and in
   * tests, where the in-process queue is the point.
   */
  readonly requireDurable: boolean;
};

export type CreatedQueue = {
  readonly queue: JobQueue;
  readonly backend: QueueBackend;
};

/**
 * Builds the queue for this process.
 *
 * Returns the backend it chose alongside the queue, so startup can log which one is
 * running. A service that silently degraded to an in-memory queue and looked
 * identical in its logs is how you discover the degradation from a customer's
 * missing webhook.
 */
export function createJobQueue(options: CreateQueueOptions): CreatedQueue {
  const { redisUrl, logger, requireDurable } = options;

  if (redisUrl !== undefined) {
    // The one thing worse than no Redis backend is a Redis backend that quietly
    // isn't one. `REDIS_URL` being set means the operator expects durable
    // queueing, and returning the in-memory queue while logging at `info` would
    // let that expectation go unmet for as long as nobody reads the logs.
    if (requireDurable) {
      throw new Error(
        "REDIS_URL is set but the Redis queue backend is not implemented. " +
          "See apps/worker/src/queue/redis-queue.ts for why, and implement it against " +
          "the JobQueue interface in queue/types.ts before running with a durable queue.",
      );
    }
    logger.warn("REDIS_URL is set but the Redis backend is unimplemented; using in-process queue", {
      // The URL is not logged. It carries credentials on Render.
      hasRedisUrl: true,
      backend: "memory",
    });
  } else if (requireDurable) {
    throw new Error(
      "REDIS_URL is required in production. render.yaml wires it from the voxai-keyvalue service.",
    );
  }

  logger.warn("using the in-process job queue; pending jobs do not survive a restart", {
    backend: "memory",
    // Named so the gap is discoverable from a log search rather than only from
    // this comment.
    unreconciledKind: "webhook.deliver",
  });

  return {
    queue: new MemoryJobQueue({
      logger: logger.child({ component: "queue" }),
      // Production processes jobs as they arrive; a test drains explicitly.
      autoRun: true,
    }),
    backend: "memory",
  };
}

/** A quiet queue for a script or a test that needs one but asserts nothing about it. */
export function createSilentQueue(): JobQueue {
  return new MemoryJobQueue({ logger: createLogger("error") });
}
