import { closeDb, getDb } from "@voxai/db";
import { describeEnv, hasStorageConfig, workerEnv } from "./config/env";
import { createLogger, thrownFields } from "./observability/logger";
import { PostgresJobQueue } from "./queue/postgres-queue";
import { runSchedulerTick } from "./scheduling/tick";

/**
 * The cron entry point — `pnpm --filter @voxai/worker scheduler`, the
 * `voxai-scheduler` service in `render.yaml`, firing every five minutes.
 *
 * Runs one tick and exits. A cron process that lingered would overlap the next
 * invocation and hold a database connection between them for nothing.
 *
 * ## It enqueues and nothing else
 *
 * The tick writes jobs into the Postgres queue and `voxai-worker` runs them. This
 * process registers no handlers and never starts the queue's poll loop, so it cannot
 * end up running a campaign itself and competing with the worker for the same
 * contacts. The jobs it enqueues outlive it, which is the point.
 *
 * ## Exit codes
 *
 * A tick with a failed step exits non-zero so Render marks the run failed and it is
 * visible, but the failure is per step: the other steps still ran. Exiting zero on a
 * partial tick would make a persistently broken sweep invisible forever.
 */

/**
 * Ceiling on a whole tick.
 *
 * Below the five-minute cron interval, so a hung tick is killed before the next one
 * starts rather than overlapping it indefinitely. The steps are individually bounded by
 * `LIMIT`s, so this is a backstop against a stuck query rather than the primary control.
 */
const TICK_TIMEOUT_MS = 240_000;

async function main(): Promise<void> {
  const env = workerEnv();
  const logger = createLogger(env.LOG_LEVEL, { service: "scheduler" });

  logger.info("scheduler tick starting", describeEnv(env));

  const queue = new PostgresJobQueue({ db: getDb(), logger: logger.child({ component: "queue" }) });

  const timeout = setTimeout(() => {
    logger.error("tick exceeded its time limit; exiting", { limitMs: TICK_TIMEOUT_MS });
    process.exit(1);
  }, TICK_TIMEOUT_MS);
  // Does not hold the event loop open on its own, so a tick that finishes early exits
  // immediately instead of waiting out the timer.
  timeout.unref();

  let exitCode = 0;

  try {
    const summary = await runSchedulerTick({
      queue,
      logger,
      now: () => new Date(),
      hasStorage: hasStorageConfig(env),
    });
    if (summary.failedSteps > 0) {
      exitCode = 1;
    }
  } catch (cause) {
    // `runSchedulerTick` catches per step, so reaching here means something outside a
    // step failed — the database being unreachable, most likely.
    logger.error("tick failed", thrownFields(cause));
    exitCode = 1;
  } finally {
    clearTimeout(timeout);
    try {
      await queue.close();
      await closeDb();
    } catch (cause) {
      logger.error("tick cleanup failed", thrownFields(cause));
      exitCode = 1;
    }
  }

  process.exit(exitCode);
}

await main();
