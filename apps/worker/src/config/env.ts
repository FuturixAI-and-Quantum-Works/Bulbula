import { z } from "zod";

/**
 * The worker's environment, parsed once at startup.
 *
 * Every variable the service reads goes through here so a missing one fails
 * immediately with the variable's name, rather than surfacing an hour into a
 * campaign as an `undefined` in a URL. `render.yaml` is the source of truth for
 * which of these each service actually receives: the worker gets S3 and Resend,
 * the cron does not, which is why the storage block is optional rather than
 * required.
 *
 * Nothing in here is ever logged. `describeEnv` exists so startup can report what
 * is configured by naming fields, never by printing values.
 */

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),

  /** Also holds the job queue (the `job` table), so the worker needs nothing else. */
  DATABASE_URL: z.string().url("DATABASE_URL must be a postgres:// connection string."),

  /** Where the engine's `POST /calls` lives. Private network on Render. */
  ENGINE_INTERNAL_URL: z.string().url().default("http://localhost:3001"),

  /**
   * Authenticates the worker to the engine. Optional because a local engine may run
   * without one; on Render it is copied from the engine's generated value, and the
   * engine refuses to boot in production without it.
   */
  ENGINE_INTERNAL_TOKEN: z.string().min(16).optional(),

  // --- storage ------------------------------------------------------------
  // Recordings and knowledge base uploads. Absent on the cron service, which
  // never touches object storage.
  S3_BUCKET: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).default("us-west-2"),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** Set for R2 or MinIO. Absent for real AWS S3. */
  S3_ENDPOINT: z.string().url().optional(),

  /**
   * Signs outbound customer webhooks, and is the fallback when a workspace has no
   * per-endpoint secret. A customer verifies our signature with it, so rotating it
   * breaks every verifier that has not been updated.
   */
  WEBHOOK_SIGNING_SECRET: z.string().min(32).optional(),

  /**
   * How many jobs one worker process runs at once.
   *
   * This is a ceiling on *our* concurrency, unrelated to a campaign's own
   * `concurrency`. Kept low because every job holds a database connection and the
   * pool defaults to five per process.
   */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(4),

  /**
   * Lets knowledge sources, webhook endpoints and recording downloads reach private,
   * loopback and link-local addresses. Off by default, because any workspace admin chooses
   * those URLs and the worker can reach internal services and cloud metadata. Turn it on
   * only on a self-hosted install whose sources live on a private network.
   */
  OUTBOUND_ALLOW_PRIVATE_NETWORKS: z
    .enum(["0", "1", "false", "true"])
    .default("0")
    .transform((value) => value === "1" || value === "true"),
});

export type WorkerEnv = z.infer<typeof envSchema>;

let cached: WorkerEnv | undefined;

/**
 * The parsed environment.
 *
 * A function rather than a module constant so importing a type from this file
 * does not throw in a test that never touches the environment.
 */
export function workerEnv(): WorkerEnv {
  if (cached !== undefined) {
    return cached;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // Thrown rather than returned as a `Result`: a process that cannot read its
    // own configuration has nothing useful to do, and failing at startup beats
    // failing on the first job. The message names the variables and prints none
    // of their values.
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("\n  ");
    throw new Error(`Invalid worker configuration:\n  ${problems}`);
  }

  cached = parsed.data;
  return cached;
}

/** Discards the cache, so a test can reparse after changing `process.env`. */
export function resetEnvCache(): void {
  cached = undefined;
}

/**
 * Whether object storage is configured.
 *
 * Checked before enqueueing a recording fetch rather than inside the job, so a
 * misconfigured deploy fails visibly at startup instead of dead-lettering every
 * recording after its provider retention window has already closed.
 */
export function hasStorageConfig(env: WorkerEnv): boolean {
  return (
    env.S3_BUCKET !== undefined &&
    env.S3_ACCESS_KEY_ID !== undefined &&
    env.S3_SECRET_ACCESS_KEY !== undefined
  );
}

/**
 * What is configured, by field name only.
 *
 * The startup log line. Booleans rather than values, because the alternative is
 * one careless template literal away from putting a secret key into a log
 * aggregator that retains it for a year.
 */
export function describeEnv(env: WorkerEnv) {
  // Inferred and checked with `satisfies` rather than annotated as a broad dictionary:
  // the caller keeps the exact key set while the shape is still proven loggable.
  return {
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    concurrency: env.WORKER_CONCURRENCY,
    hasEngineToken: env.ENGINE_INTERNAL_TOKEN !== undefined,
    hasStorage: hasStorageConfig(env),
    hasWebhookSecret: env.WEBHOOK_SIGNING_SECRET !== undefined,
    allowsPrivateNetworks: env.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
  } satisfies Readonly<Record<string, string | number | boolean>>;
}
