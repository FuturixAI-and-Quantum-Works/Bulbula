import { defineConfig } from "drizzle-kit";

/**
 * Migrations are generated as SQL files and committed, rather than pushed from
 * the schema at deploy time.
 *
 * `drizzle-kit push` diffs the live database against the schema and applies
 * whatever it infers, which is fine locally and unacceptable against production:
 * a rename reads as a drop plus an add, and the data goes with it. Generated files
 * are reviewable in a pull request and run identically in every environment.
 */
export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
  // The schema needs pgvector, not PostGIS. Migration 0000 creates the `vector`
  // extension by hand because the generator does not emit it, so the database
  // must have pgvector installed (the `pgvector/pgvector` image does).
  verbose: true,
  strict: true,
});
