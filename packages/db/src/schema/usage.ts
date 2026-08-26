import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { workspace } from "./workspace";

/**
 * The billing ledger.
 *
 * Append-only. A balance is the sum of its entries rather than a mutable number,
 * because a mutable balance has no answer to "why is it this?" and no way to
 * recover from a bug that decremented it wrongly. Recomputing from the ledger
 * always gives the right number.
 *
 * The workspace still carries a cached `balanceMicros` for the read path, since
 * summing a year of entries on every page load is not viable. That cache is
 * derived and can be rebuilt from here at any time.
 */

export const ledgerEntry = pgTable(
  "ledger_entry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      // Restrict, not cascade. The ledger is the financial record, and it must
      // outlive a workspace deletion until the account is settled.
      .references(() => workspace.id, { onDelete: "restrict" }),

    /**
     * `call_charge`, `topup`, `refund`, `adjustment`, `number_rental`.
     *
     * A charge is negative and a credit positive, so the running balance is a
     * plain sum with no per-kind branching.
     */
    kind: text("kind").notNull(),

    /**
     * Signed micro-dollars. Integer for exactness: this is money, and a float
     * accumulates error across a year of per-call charges.
     */
    amountMicros: bigint("amount_micros", { mode: "number" }).notNull(),

    /** Shown on the invoice line. */
    description: text("description").notNull(),

    /**
     * The call, campaign, or number this entry is for. Untyped on purpose: a
     * foreign key per kind would mean five nullable columns and a check
     * constraint, for a field only ever used to build a link in the UI.
     */
    referenceId: uuid("reference_id"),
    referenceKind: text("reference_kind"),

    /** Per-provider split for a call charge, so an invoice line can be expanded. */
    breakdown: jsonb("breakdown").$type<Record<string, number>>(),

    /**
     * Idempotency key, so a retried webhook or a re-run worker cannot charge
     * twice. The single most important constraint in this table: a duplicated
     * charge is a refund and an apology.
     */
    idempotencyKey: text("idempotency_key"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The statement query: one workspace, newest first.
    index("ledger_entry_workspace_created_idx").on(table.workspaceId, table.createdAt.desc()),
    uniqueIndex("ledger_entry_idempotency_key")
      .on(table.workspaceId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    // Finding the charge for a given call, for the call detail page.
    index("ledger_entry_reference_idx")
      .on(table.referenceId)
      .where(sql`${table.referenceId} is not null`),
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
    totalCostMicros: bigint("total_cost_micros", { mode: "number" }).notNull().default(0),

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
