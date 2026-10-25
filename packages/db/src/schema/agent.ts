import { relations, sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AgentConfig, Tool } from "@voxai/core";
import { workspace } from "./workspace";

/**
 * Agents, and their version history.
 *
 * ## Why versions are a separate table
 *
 * A call can run for twenty minutes. If someone edits the agent while a call is
 * in progress, the call must keep the configuration it started with: swapping a
 * voice or a prompt mid-conversation produces an agent that audibly changes
 * personality, and a transcript that cannot be explained afterwards.
 *
 * So `agent` holds identity and the current pointer, and every save appends an
 * immutable `agentVersion` row. A call records the version number it pinned, which
 * also means a call from three months ago can still be explained by the exact
 * config that produced it.
 */

export const agent = pgTable(
  "agent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      // Cascade: an agent has no meaning outside its workspace, and its versions
      // and calls cascade in turn.
      .references(() => workspace.id, { onDelete: "cascade" }),

    name: text("name").notNull(),
    /** Shown in lists. Never spoken to a caller. */
    description: text("description"),

    /**
     * The version a new call will pin. Nullable because an agent exists as a draft
     * before its first save, and a draft cannot be called.
     */
    currentVersion: integer("current_version"),

    /**
     * Soft delete. A hard delete would take the call history with it, which is
     * the audit trail.
     */
    archivedAt: timestamp("archived_at", { withTimezone: true }),

    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    // The list query: an agent list for a workspace, newest first, excluding
    // archived. Ordering is in the index so the common page needs no sort.
    index("agent_workspace_updated_idx").on(table.workspaceId, table.updatedAt.desc()),
    uniqueIndex("agent_workspace_name_key").on(table.workspaceId, table.name),
  ],
);

/**
 * One immutable snapshot of an agent's configuration.
 *
 * Nothing here is ever updated. A change appends a row with the next version
 * number, which is what lets a live call hold a stable reference and a historical
 * call stay explainable.
 */
export const agentVersion = pgTable(
  "agent_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    /** Monotonic per agent, starting at 1. */
    version: integer("version").notNull(),

    /**
     * The whole configuration, validated by `agentConfigSchema` before it is
     * written and typed by it on the way out.
     *
     * A jsonb column rather than thirty typed columns because this shape changes
     * with every provider capability we add, and a migration per field would slow
     * that to a crawl. The tradeoff is accepted knowingly: the schema is enforced
     * in the application at the boundary, not by the database.
     */
    config: jsonb("config").$type<AgentConfig>().notNull(),

    /**
     * The system prompt, kept out of `config` because it is large, edited
     * constantly, and worth reading without pulling the whole blob.
     */
    systemPrompt: text("system_prompt").notNull().default(""),

    /** Per-language prompt overrides, for a multilingual agent. */
    localizedPrompts: jsonb("localized_prompts").$type<Record<string, string>>(),

    /** What changed, for the version history UI. */
    changeNote: text("change_note"),

    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_version_agent_version_key").on(table.agentId, table.version),
    // The engine's hot path: fetch one exact version at call setup.
    index("agent_version_lookup_idx").on(table.agentId, table.version),
  ],
);

/**
 * Tools an agent may call.
 *
 * Workspace-scoped rather than agent-scoped, because the useful tools are shared:
 * one "look up order" endpoint serves every agent a company runs, and duplicating
 * it per agent means updating it in six places.
 */
export const tool = pgTable(
  "tool",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    /** The function name the model sees. */
    name: text("name").notNull(),
    description: text("description").notNull(),

    /** `http` or `builtin`, matching the core tool union's discriminant. */
    kind: text("kind").notNull(),

    /**
     * The tool definition, validated by `toolSchema` before it is written.
     *
     * Typed as the core `Tool` rather than a loose dictionary, so a query reading
     * this column gets the discriminated union and has to narrow on `kind` before
     * touching `http` or `builtin`.
     */
    definition: jsonb("definition").$type<Tool>().notNull(),

    /**
     * The credential this tool authenticates with. Restrict rather than cascade:
     * deleting a credential that a live tool depends on should fail loudly, since
     * the alternative is an agent that silently starts failing its tool calls
     * mid-campaign.
     */
    credentialId: uuid("credential_id"),

    // --- a secret header, all null when the tool needs none -------------------
    //
    // For a tool built in the dashboard, such as a booking endpoint behind an API key.
    // Envelope-encrypted by `encryptCredential` in the same five columns a provider
    // credential uses, and added to the request only when a call sends it, so it is never
    // in `definition`, never shown to the model, and never in a transcript.
    /** Which header the secret goes in. Plaintext: the name is not the secret. */
    secretHeaderName: text("secret_header_name"),
    secretCiphertext: text("secret_ciphertext"),
    secretIv: text("secret_iv"),
    secretAuthTag: text("secret_auth_tag"),
    secretWrappedDataKey: text("secret_wrapped_data_key"),
    secretKeyVersion: text("secret_key_version"),
    /** The secret's last characters, so the dashboard can show which one is stored. */
    secretDisplayHint: text("secret_display_hint"),

    enabled: boolean("enabled").notNull().default(true),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("tool_workspace_name_key").on(table.workspaceId, table.name),
    index("tool_workspace_idx").on(table.workspaceId),
  ],
);

export const agentRelations = relations(agent, ({ one, many }) => ({
  workspace: one(workspace, { fields: [agent.workspaceId], references: [workspace.id] }),
  versions: many(agentVersion),
}));

export const agentVersionRelations = relations(agentVersion, ({ one }) => ({
  agent: one(agent, { fields: [agentVersion.agentId], references: [agent.id] }),
}));

export const toolRelations = relations(tool, ({ one }) => ({
  workspace: one(workspace, { fields: [tool.workspaceId], references: [workspace.id] }),
}));
