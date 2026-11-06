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
import { workspace } from "./workspace";

/**
 * Contact lists a workspace keeps, to call again in more than one campaign.
 *
 * A campaign copies a list's contacts into its own `campaign_contact` rows when it is
 * created, rather than pointing at the list. A campaign's contacts change as it runs
 * (attempts, state, the last call), and a list edited later must not rewrite the history of
 * a campaign that already called it.
 */

export const audience = pgTable(
  "audience",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** The upload's columns, so a campaign's goal can offer them as `{column}`. */
    columns: jsonb("columns").$type<string[]>().notNull().default([]),
    /** Counted at upload, so the list page needs no aggregate per row. */
    contactCount: integer("contact_count").notNull().default(0),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("audience_workspace_name_key").on(table.workspaceId, table.name),
    index("audience_workspace_created_idx").on(table.workspaceId, table.createdAt.desc()),
  ],
);

/** One person on a contact list: the same shape a campaign's contact starts from. */
export const audienceContact = pgTable(
  "audience_contact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    audienceId: uuid("audience_id")
      .notNull()
      .references(() => audience.id, { onDelete: "cascade" }),
    /** E.164. */
    toNumber: text("to_number").notNull(),
    variables: jsonb("variables").$type<Record<string, string>>().notNull().default({}),
    referenceId: text("reference_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("audience_contact_audience_idx").on(table.audienceId)],
);

export const audienceRelations = relations(audience, ({ one, many }) => ({
  workspace: one(workspace, { fields: [audience.workspaceId], references: [workspace.id] }),
  contacts: many(audienceContact),
}));

export const audienceContactRelations = relations(audienceContact, ({ one }) => ({
  audience: one(audience, { fields: [audienceContact.audienceId], references: [audience.id] }),
}));
