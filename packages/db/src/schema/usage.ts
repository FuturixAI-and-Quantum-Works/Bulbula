import { sql } from "drizzle-orm";
import {
  bigint,
  doublePrecision,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { RateKind } from "@voxai/core";
import { workspace } from "./workspace";

/**
 * What a workspace pays its providers, per unit, for pricing its calls.
 *
 * Entered by the workspace from its own provider plans, because a self-hosted platform sees
 * no one's bill and any price written into the product would be wrong for most of them.
 * One row per provider per kind; the unit is fixed by the kind (`rateKindUnits`), and the
 * currency is the workspace's.
 */
export const providerRate = pgTable(
  "provider_rate",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    kind: text("kind").$type<RateKind>().notNull(),
    amount: doublePrecision("amount").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("provider_rate_workspace_provider_kind_key").on(
      table.workspaceId,
      table.provider,
      table.kind,
    ),
  ],
);

/**
 * Daily rollups, so the analytics page does not aggregate raw calls.
 *
 * A workspace with a year of history has millions of call rows, and summing them
 * per page view is both slow and wasteful when the answer for any day but today
 * can never change. The worker writes one row per workspace per day; today's row
 * is rewritten as calls land.
 */
export const dailyUsage = pgTable(
  "daily_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    /** The day, in the workspace's own timezone rather than UTC. */
    day: timestamp("day", { withTimezone: true, mode: "date" }).notNull(),

    /** Nullable, so a row can be either a workspace total or a per-agent split. */
    agentId: uuid("agent_id"),

    callCount: bigint("call_count", { mode: "number" }).notNull().default(0),
    answeredCount: bigint("answered_count", { mode: "number" }).notNull().default(0),
    totalDurationSec: bigint("total_duration_sec", { mode: "number" }).notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    /*
      One row per workspace per day per agent, and the upsert target that makes
      rewriting today's row safe under concurrency.

      `nullsNotDistinct` is the load-bearing part, and without it this constraint did
      not do the job its own comment claimed. Postgres unique indexes are
      `NULLS DISTINCT` by default: two NULLs are treated as different values, so they
      never conflict. `agentId` is NULL on exactly the rows that matter most — the
      workspace totals — so two rollups of the same day each inserted a fresh total
      instead of updating one, and the analytics page would have summed duplicates
      into a number twice the truth.

      Verified rather than reasoned about: two identical inserts with `agent_id`
      NULL produced 2 rows under the old index and are rejected under this one.

      A named `unique()` constraint rather than `uniqueIndex()`, because Drizzle
      exposes `nullsNotDistinct()` only on the constraint builder.
    */
    unique("daily_usage_workspace_day_agent_key")
      .on(table.workspaceId, table.day, table.agentId)
      .nullsNotDistinct(),
    index("daily_usage_workspace_day_idx").on(table.workspaceId, table.day.desc()),
  ],
);
