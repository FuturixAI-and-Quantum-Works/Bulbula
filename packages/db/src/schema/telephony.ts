import { relations, sql } from "drizzle-orm";
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { IvrConfig } from "@voxai/core";
import { agent } from "./agent";
import { workspace } from "./workspace";

/**
 * Phone numbers a workspace controls, and where their inbound calls go.
 */

export const phoneNumber = pgTable(
  "phone_number",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    /** E.164. Unique across the platform: a number belongs to one workspace. */
    e164: text("e164").notNull(),

    provider: text("provider").notNull(),
    /** The carrier's own id, needed to release or reconfigure the number. */
    providerNumberId: text("provider_number_id"),

    /** ISO 3166-1 alpha-2, for showing a flag and for regulatory rules. */
    country: text("country").notNull(),
    /** Friendly label, so a list of numbers is readable. */
    label: text("label"),

    voiceEnabled: boolean("voice_enabled").notNull().default(true),
    smsEnabled: boolean("sms_enabled").notNull().default(false),

    /**
     * The agent that answers calls to this number.
     *
     * Set null rather than cascade: archiving an agent should leave the number in
     * the workspace, unbound, rather than releasing a number the customer pays
     * for and may have printed on something.
     */
    inboundAgentId: uuid("inbound_agent_id").references(() => agent.id, { onDelete: "set null" }),

    /**
     * Keypad menu for this number, when inbound calls should route by digit
     * before reaching an agent. Validated by `ivrConfigSchema` on write.
     */
    ivrConfig: jsonb("ivr_config").$type<IvrConfig>(),

    /** When the number was bought, for proration. */
    acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when released. Kept so historical calls still resolve their number. */
    releasedAt: timestamp("released_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("phone_number_e164_key").on(table.e164),
    index("phone_number_workspace_idx").on(table.workspaceId),
    // The inbound webhook's lookup: a call arrives for a number and we need its
    // agent in one query, before the caller hears silence.
    index("phone_number_inbound_idx").on(table.e164, table.inboundAgentId),
  ],
);

export const phoneNumberRelations = relations(phoneNumber, ({ one }) => ({
  workspace: one(workspace, { fields: [phoneNumber.workspaceId], references: [workspace.id] }),
  inboundAgent: one(agent, { fields: [phoneNumber.inboundAgentId], references: [agent.id] }),
}));
