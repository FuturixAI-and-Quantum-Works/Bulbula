import { relations, sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { McpTool } from "@voxai/core";
import { workspace } from "./workspace";

/**
 * MCP servers a workspace has connected, whose tools its agents may call mid-call.
 *
 * Workspace-scoped like `tool`: one CRM's server serves every agent a company runs. An
 * agent opts in by listing a server's id in its config's `mcpServerIds`.
 *
 * The server's secret header, when it has one, is envelope-encrypted exactly as a
 * provider credential is, in the same five columns, by `encryptCredential`. A database
 * dump without the master key does not reveal it.
 */
export const mcpServer = pgTable(
  "mcp_server",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      // Cascade: a deleted workspace's servers, and the secrets they hold, must not
      // outlive it.
      .references(() => workspace.id, { onDelete: "cascade" }),

    /** What the dashboard calls it. Unique per workspace. */
    name: text("name").notNull(),
    /** The Streamable HTTP endpoint, validated by `mcpServerUrlSchema` before it is written. */
    url: text("url").notNull(),

    // --- the secret header, all null when the server needs none --------------
    /** Which header the secret goes in. Plaintext: the name is not the secret. */
    authHeaderName: text("auth_header_name"),
    authCiphertext: text("auth_ciphertext"),
    authIv: text("auth_iv"),
    authTag: text("auth_tag"),
    authWrappedDataKey: text("auth_wrapped_data_key"),
    authKeyVersion: text("auth_key_version"),
    /** The secret's last characters, so two servers' tokens can be told apart. */
    authDisplayHint: text("auth_display_hint"),

    /**
     * How the server is signed in to: `header` for a fixed secret header (or none), `oauth`
     * for a sign-in whose tokens are below and are renewed as they expire.
     */
    authKind: text("auth_kind").$type<"header" | "oauth">().notNull().default("header"),

    // --- an OAuth sign-in, all null for a header server -------------------------
    /**
     * The client Bulbula signed in as, the token endpoint, the resource and the tokens
     * themselves, encrypted together as one credential: the refresh token and a client
     * secret are as sensitive as any key.
     */
    oauthCiphertext: text("oauth_ciphertext"),
    oauthIv: text("oauth_iv"),
    oauthTag: text("oauth_auth_tag"),
    oauthWrappedDataKey: text("oauth_wrapped_data_key"),
    oauthKeyVersion: text("oauth_key_version"),
    /** When the access token expires, in plaintext so a renewal is due without decrypting. */
    oauthExpiresAt: timestamp("oauth_expires_at", { withTimezone: true }),

    /**
     * The server's tools as of the last refresh, validated by `mcpToolListSchema`.
     *
     * A snapshot so a call offers them without listing them first, which would put a
     * round trip at the start of every call.
     */
    tools: jsonb("tools").$type<McpTool[]>().notNull().default([]),
    toolsRefreshedAt: timestamp("tools_refreshed_at", { withTimezone: true }),
    /** Why the last refresh failed, cleared by the next one that works. */
    lastErrorMessage: text("last_error_message"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("mcp_server_workspace_name_key").on(table.workspaceId, table.name),
    index("mcp_server_workspace_idx").on(table.workspaceId),
  ],
);

export const mcpServerRelations = relations(mcpServer, ({ one }) => ({
  workspace: one(workspace, { fields: [mcpServer.workspaceId], references: [workspace.id] }),
}));

/**
 * An OAuth sign-in that has sent someone to a server's sign-in page and is waiting for
 * them to come back.
 *
 * Keyed by the `state` sent with them, which the callback must present. Holds the PKCE
 * verifier and the client, which the code exchange needs and the browser must never see.
 * A row is deleted when the callback takes it, and one older than `expiresAt` is refused.
 */
export const mcpOAuthFlow = pgTable(
  "mcp_oauth_flow",
  {
    state: text("state").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** The server being signed in to again, or null for a server being added. */
    serverId: uuid("server_id").references(() => mcpServer.id, { onDelete: "cascade" }),
    /** The name and URL a new server is stored with once the sign-in completes. */
    name: text("name").notNull(),
    url: text("url").notNull(),

    /** `codeVerifier`, the client and the token endpoint, encrypted together. */
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    wrappedDataKey: text("wrapped_data_key").notNull(),
    keyVersion: text("key_version").notNull(),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("mcp_oauth_flow_workspace_idx").on(table.workspaceId)],
);
