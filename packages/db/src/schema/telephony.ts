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
 * Phone numbers a workspace has imported from its own carrier account, and where their
 * inbound calls go. Bulbula never buys or releases a number at the carrier.
 */

export const phoneNumber = pgTable(
  "phone_number",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    /**
     * E.164. Unique among active rows: the engine finds the answering workspace from the
     * dialled number alone, so a number is active in at most one workspace.
     */
    e164: text("e164").notNull(),

    provider: text("provider").notNull(),
    /** The carrier's own id, needed to read or set the number's webhook. */
    providerNumberId: text("provider_number_id"),

    /**
     * ISO 3166-1 alpha-2, when known. Null for imported numbers, because the carriers' list
     * APIs do not return a reliable country.
     */
    country: text("country"),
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

    /** When the number was added to Bulbula. */
    acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * When the number was removed from Bulbula. The row is kept so historical calls still
     * resolve their number, and importing the number again reactivates it.
     */
    releasedAt: timestamp("released_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    // Partial, so a number removed from one workspace can be imported into another while
    // its old row keeps resolving historical calls.
    uniqueIndex("phone_number_e164_active_key")
      .on(table.e164)
      .where(sql`${table.releasedAt} is null`),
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
