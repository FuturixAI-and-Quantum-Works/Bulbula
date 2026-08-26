import { closeDb } from "@voxai/db";
import { describeEnv, hasStorageConfig, workerEnv } from "./config/env";
import { createLogger, thrownFields } from "./observability/logger";
import { createJobQueue } from "./queue/redis-queue";
import { registerHandlers } from "./router";
import { runSchedulerTick } from "./scheduling/tick";

/**
 * The cron entry point — `pnpm --filter @voxai/worker scheduler`, the
 * `voxai-scheduler` service in `render.yaml`, firing every five minutes.
 *
 * Runs one tick and exits. A cron process that lingered would overlap the next
 * invocation and hold a database connection between them for nothing.
 *
 * ## Why this registers handlers at all
 *
 * A tick only enqueues. But `render.yaml` gives the cron `REDIS_URL` and expects the
 * worker service to consume what it enqueues, and this process must not be the one
 * running the jobs — so handlers are registered **only** when the queue backend is the
 * in-process one, where the jobs would otherwise vanish with the process. With a real
 * broker the tick enqueues and exits, and `voxai-worker` picks the work up.
 *
 * That distinction is the one thing to get right here. Registering handlers
 * unconditionally would have the cron executing campaign runs on a five-minute
 * schedule, competing with the worker for the same contacts — which the claim query
 * would survive, but which would make the cron's runtime unbounded and defeat the
 * point of the split.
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

  const { queue, backend } = createJobQueue({
    redisUrl: env.REDIS_URL,
    logger,
    requireDurable: false,
  });

  // Only when the jobs would otherwise be lost with this process. See the header.
  if (backend === "memory") {
    logger.warn("in-process queue: this tick will also run the jobs it enqueues", { backend });
    registerHandlers({ env, queue, logger });
    await queue.start();
  }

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
