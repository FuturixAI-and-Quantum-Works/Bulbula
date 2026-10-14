import { closeDb, getDb } from "@voxai/db";
import { describeEnv, hasStorageConfig, workerEnv } from "./config/env";
import { createLogger, thrownFields } from "./observability/logger";
import { PostgresJobQueue } from "./queue/postgres-queue";
import { registerHandlers } from "./router";

/**
 * The worker entry point — `pnpm --filter @voxai/worker start`, the `voxai-worker`
 * service in `render.yaml`.
 *
 * A long-running process that consumes the Postgres job queue. It does not schedule
 * anything; the cron in `scheduler.ts` enqueues into the same table, and keeping the two
 * apart is what lets the worker scale on queue depth while the scheduler stays a single
 * ticking instance. Several worker instances can run at once: each claim locks its rows
 * with `SKIP LOCKED`, so no job is handed to two of them.
 *
 * ## Draining on SIGTERM
 *
 * Render sends SIGTERM and then waits before killing the process. That window is the
 * only chance to finish an in-flight job cleanly, and for this service it matters more
 * than usual: a campaign runner interrupted between placing a call and recording that
 * it placed it leaves a contact in `dialing` with no `lastCallId`, which then needs the
 * reconciliation in `campaign/contacts.ts` to resolve. Draining avoids creating that
 * work in the first place.
 *
 * The handler is idempotent, because Render can send SIGTERM twice and because SIGINT
 * arrives on a local Ctrl-C — a second shutdown starting while the first is draining
 * would close the pool from under an in-flight query.
 */

async function main(): Promise<void> {
  const env = workerEnv();
  const logger = createLogger(env.LOG_LEVEL, { service: "worker" });

  logger.info("worker starting", describeEnv(env));

  if (env.OUTBOUND_ALLOW_PRIVATE_NETWORKS) {
    logger.warn(
      "OUTBOUND_ALLOW_PRIVATE_NETWORKS is on, so knowledge sources, webhooks and recording downloads can reach private and internal addresses.",
      { nodeEnv: env.NODE_ENV },
    );
  }

  const queue = new PostgresJobQueue({
    db: getDb(),
    logger: logger.child({ component: "queue" }),
    concurrency: env.WORKER_CONCURRENCY,
  });

  const { storage } = registerHandlers({ env, queue, logger });

  await queue.start();

  logger.info("worker ready", {
    backend: "postgres",
    hasStorage: hasStorageConfig(env) && storage !== null,
    concurrency: env.WORKER_CONCURRENCY,
  });

  let shuttingDown = false;

  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      logger.warn("shutdown already in progress", { signal });
      return;
    }
    shuttingDown = true;
    logger.info("draining before shutdown", { signal });

    void (async () => {
      try {
        // Queue first, then the pool. Reversing these cuts an in-flight job's query
        // off mid-statement, which is exactly the half-finished state draining exists
        // to avoid.
        await queue.close();
        await closeDb();
        logger.info("shutdown complete", { signal });
        process.exit(0);
      } catch (cause) {
        logger.error("shutdown failed", { signal, ...thrownFields(cause) });
        process.exit(1);
      }
    })();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  // An unhandled rejection is a bug, and continuing after one means running with
  // state nobody reasoned about. Logged with no payload — a rejection value can be a
  // provider response carrying a credential — then the process exits so Render
  // restarts it clean.
  process.on("unhandledRejection", (cause: unknown) => {
    logger.error("unhandled rejection; exiting", thrownFields(cause));
    process.exit(1);
  });
}

await main();
