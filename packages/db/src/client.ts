import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { Pool, type PoolConfig } from "pg";
import { z } from "zod";
import * as schema from "./schema";

/**
 * The database client.
 *
 * One pool per process, reused across requests. Creating a pool per request is
 * the classic serverless mistake: each one opens its own connections, and
 * Postgres runs out of slots long before the app runs out of CPU.
 */

const envSchema = z.object({
  DATABASE_URL: z.string().url("DATABASE_URL must be a postgres:// connection string."),
  /**
   * Pool ceiling per process.
   *
   * Small on purpose. Render's Postgres sits behind PgBouncer in transaction
   * mode, so a connection is only held for the length of a statement and a few
   * per process is plenty. Sizing this like a direct connection pool is how a
   * handful of instances exhausts the server.
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
});

function readEnv() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // Thrown rather than returned: a process that cannot reach its database has
    // nothing useful to do, and failing at startup is far better than failing on
    // the first request.
    throw new Error(`Invalid database configuration: ${parsed.error.message}`);
  }
  return parsed.data;
}

function createPool(): Pool {
  const env = readEnv();

  // Render requires TLS and presents a certificate signed by its own internal
  // CA, which Node does not trust by default. Verification is therefore off for
  // remote connections, which is what Render's own documentation specifies. The
  // connection still travels Render's private network rather than the internet.
  const isLocal = env.DATABASE_URL.includes("localhost") || env.DATABASE_URL.includes("127.0.0.1");

  const config: PoolConfig = {
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    // A connection sitting idle for half a minute is not coming back into use
    // before the next one is created anyway.
    idleTimeoutMillis: 30_000,
    // Fail fast on a connection attempt. The alternative is a request hanging
    // for the default two minutes while a caller listens to silence.
    connectionTimeoutMillis: 5_000,
  };

  // Assigned rather than spread conditionally, so a local connection has no
  // `ssl` key at all. `pg` treats an explicit `ssl: undefined` differently from
  // an absent one on some versions.
  if (!isLocal) {
    config.ssl = { rejectUnauthorized: false };
  }

  return new Pool(config);
}

/**
 * Cached on `globalThis` so Next's dev server does not open a new pool on every
 * hot reload. Without this, an afternoon of editing leaks pools until Postgres
 * refuses new connections, and the symptom looks like an unrelated bug.
 */
// SAFETY: `globalThis` is intentionally being given one extra property. The
// declared type is `Pool | undefined` rather than optional, because the pool is
// cleared by assigning undefined on shutdown, and `exactOptionalPropertyTypes`
// treats an optional property and one that may hold undefined as different types.
const globalForDb = globalThis as typeof globalThis & {
  voxaiPool: Pool | undefined;
};

function getPool(): Pool {
  const existing = globalForDb.voxaiPool;
  if (existing !== undefined) {
    return existing;
  }
  const pool = createPool();
  globalForDb.voxaiPool = pool;
  return pool;
}

/**
 * The Drizzle client.
 *
 * A getter rather than a value, so importing this module does not connect. The
 * engine and worker import schema types at startup long before they need a
 * query, and connecting on import would make a missing DATABASE_URL crash a
 * process that had no intention of touching the database yet.
 */
export function getDb() {
  return drizzle(getPool(), { schema });
}

export type Database = ReturnType<typeof getDb>;

/**
 * The client or an open transaction. Both extend Drizzle's `PgDatabase`, so a function
 * typed with this runs inside a caller's transaction or on its own, unchanged.
 */
export type DatabaseExecutor = PgDatabase<NodePgQueryResultHKT, typeof schema>;

/**
 * Closes the pool.
 *
 * Called on SIGTERM. Render sends it and then waits, so draining here is what
 * lets an in-flight query finish instead of being cut off mid-statement.
 */
export async function closeDb(): Promise<void> {
  const pool = globalForDb.voxaiPool;
  if (pool === undefined) {
    return;
  }
  globalForDb.voxaiPool = undefined;
  await pool.end();
}
