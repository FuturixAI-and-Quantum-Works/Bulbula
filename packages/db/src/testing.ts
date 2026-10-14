import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { z } from "zod";
import { getDb, type Database } from "./client";
import { isUniqueViolation } from "./errors";

/**
 * A migrated database of a package's own, for its DB-backed tests.
 *
 * Turbo runs every package's tests at once against the one `TEST_DATABASE_URL`, and the
 * worker's queue suite migrates that database and empties `job` between tests. A second
 * suite in the same database would race both. So each package gets
 * `<database>_<suffix>` on the same server, created on first use, and migrations run
 * under an advisory lock because `node --test` runs a package's test files in parallel.
 *
 * Returns null when `TEST_DATABASE_URL` is unset, so a suite can skip locally; throws in
 * CI, where skipping would hide a failure.
 */
const MIGRATION_LOCK_KEY = 7_302_015;
const DUPLICATE_DATABASE = "42P04";
const databaseNamePattern = /^[A-Za-z0-9_]+$/;
const driverErrorSchema = z.object({ code: z.string() });

export async function prepareTestDatabase(suffix: string): Promise<Database | null> {
  const baseUrl = process.env.TEST_DATABASE_URL;
  if (baseUrl === undefined) {
    if (process.env.CI !== undefined) {
      throw new Error("TEST_DATABASE_URL must be set in CI so the database tests run.");
    }
    return null;
  }

  const target = new URL(baseUrl);
  const name = `${target.pathname.slice(1)}_${suffix}`;
  if (!databaseNamePattern.test(name)) {
    throw new Error(`Refusing to create a test database named "${name}".`);
  }
  target.pathname = `/${name}`;

  const admin = new Client({ connectionString: baseUrl });
  await admin.connect();
  try {
    const existing = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (existing.rowCount === 0) {
      try {
        // An identifier cannot be a bound parameter; `name` matched the pattern above.
        await admin.query(`create database "${name}"`);
      } catch (cause) {
        // Two test files creating it at once: the loser gets 42P04, or 23505 on
        // pg_database's own name index when both passed the existence check together.
        const parsed = driverErrorSchema.safeParse(cause);
        const isDuplicate =
          parsed.success &&
          (parsed.data.code === DUPLICATE_DATABASE ||
            isUniqueViolation(cause, "pg_database_datname_index"));
        if (!isDuplicate) {
          throw new Error(`Could not create test database ${name}`, { cause });
        }
      }
    }
  } finally {
    await admin.end();
  }

  const migrator = new Client({ connectionString: target.toString() });
  await migrator.connect();
  try {
    await migrator.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await migrate(drizzle(migrator), {
      migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
    });
  } finally {
    // Ending the session releases the advisory lock.
    await migrator.end();
  }

  process.env.DATABASE_URL = target.toString();
  return getDb();
}
