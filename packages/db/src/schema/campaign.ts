import { relations, sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  CampaignOutcome,
  CampaignStatus,
  CollectField,
  ContactStatus,
  RetryConfig,
} from "@voxai/core";
import { agent } from "./agent";
import { workspace } from "./workspace";

/**
 * Campaigns: calling a list of people with one agent.
 *
 * A campaign is a plan plus a queue of contacts. Splitting it that way means
 * progress is a query over contacts rather than a counter the worker has to keep
 * correct across restarts and retries, which is the sort of thing that silently
 * drifts.
 */

export const campaign = pgTable(
  "campaign",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id")
      .notNull()
      // Restrict, like calls: a campaign is an audit record.
      .references(() => agent.id, { onDelete: "restrict" }),

    name: text("name").notNull(),

    /**
     * The brief: what the calls are for, what to find out, and how a call can end. See
     * `campaignBriefSchema` in `@voxai/core`, which validates all three on write. Empty
     * for a campaign that only reads the agent's own prompt to a list.
     */
    goal: text("goal").notNull().default(""),
    collectFields: jsonb("collect_fields").$type<CollectField[]>().notNull().default([]),
    outcomes: jsonb("outcomes").$type<CampaignOutcome[]>().notNull().default([]),

    status: text("status").$type<CampaignStatus>().notNull().default("draft"),

    /** Which of our numbers to call from. Rotated across contacts when several. */
    fromNumberIds: jsonb("from_number_ids").$type<string[]>().notNull().default([]),

    /**
     * Calls in flight at once.
     *
     * The number that decides whether a campaign works. Too high and the carrier
     * rate-limits or flags the traffic as spam; too high for the agent's providers
     * and every call gets slow at once. Ten is a conservative start.
     */
    concurrency: integer("concurrency").notNull().default(10),

    /** Retry policy, validated by `retryConfigSchema` on write. */
    retryConfig: jsonb("retry_config").$type<RetryConfig>(),

    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),

    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    index("campaign_workspace_created_idx").on(table.workspaceId, table.createdAt.desc()),
  ],
);

/**
 * One person to call in a campaign.
 *
 * Rows are written once at upload and then updated in place as the worker moves
 * through them. `attempts` lives here rather than being counted from calls, so a
 * retry decision is one row read rather than an aggregate.
 */
export const campaignContact = pgTable(
  "campaign_contact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      // Cascade: a contact row has no meaning outside its campaign. The calls it
      // produced are separate records and survive.
      .references(() => campaign.id, { onDelete: "cascade" }),

    /** E.164. */
    toNumber: text("to_number").notNull(),

    /**
     * The CSV row's other columns, substituted into the prompt. This is what makes
     * a campaign personal rather than a form letter read aloud.
     */
    variables: jsonb("variables").$type<Record<string, string>>().notNull().default({}),

    status: text("status").$type<ContactStatus>().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    /** The most recent call for this contact, for the campaign detail view. */
    lastCallId: uuid("last_call_id"),
    /** When the next retry becomes eligible. */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),

    /**
     * The caller's own row identifier, so an upload can be re-run without
     * double-calling anyone.
     */
    referenceId: text("reference_id"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    // The worker's claim query: the next contacts in one campaign that are due.
    // Partial, because a finished campaign's rows are dead weight in this index
    // and a large campaign leaves millions of them behind.
    index("campaign_contact_claim_idx")
      .on(table.campaignId, table.nextAttemptAt)
      .where(sql`${table.status} in ('pending', 'dialing')`),
    // Progress counts for the campaign page.
    index("campaign_contact_status_idx").on(table.campaignId, table.status),
    // Dedupe on re-upload.
    uniqueIndex("campaign_contact_reference_key")
      .on(table.campaignId, table.referenceId)
      .where(sql`${table.referenceId} is not null`),
  ],
);

export const campaignRelations = relations(campaign, ({ one, many }) => ({
  workspace: one(workspace, { fields: [campaign.workspaceId], references: [workspace.id] }),
  agent: one(agent, { fields: [campaign.agentId], references: [agent.id] }),
  contacts: many(campaignContact),
}));

export const campaignContactRelations = relations(campaignContact, ({ one }) => ({
  campaign: one(campaign, { fields: [campaignContact.campaignId], references: [campaign.id] }),
}));
