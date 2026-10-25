import { and, eq, inArray } from "drizzle-orm";
import {
  appError,
  err,
  mcpToolListSchema,
  ok,
  type McpServerAuth,
  type McpTool,
  type Result,
} from "@voxai/core";
import { getDb } from "./client";
import { credentialHint, decryptCredential, encryptCredential } from "./credentials";
import { isUniqueViolation } from "./errors";
import * as schema from "./schema";

/**
 * Reading and writing a workspace's MCP servers.
 *
 * The same rules as `credentials.ts`, for the same reasons: every query is scoped by
 * workspace in its own `where`, the secret header is encrypted before it reaches the
 * database, and the listing selects named safe columns so the ciphertext is never in
 * scope to leak into a page.
 */

/** A server as the dashboard shows it. Never the secret. */
export type McpServerSummary = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  /** Which header carries the secret, or null when the server needs none. */
  readonly authHeaderName: string | null;
  /** The secret's masked tail, such as `••••a91f`. */
  readonly authDisplayHint: string | null;
  readonly tools: readonly McpTool[];
  readonly toolsRefreshedAt: Date | null;
  readonly lastErrorMessage: string | null;
};

/** A server as a call needs it: where it is, the header to send, and its tools. */
export type McpServerForCall = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  /** The decrypted auth header, or empty. Lives in memory for the length of a call. */
  readonly headers: Readonly<Record<string, string>>;
  readonly tools: readonly McpTool[];
};

/**
 * A stored tool list, re-validated because a JSON column's declared type is a promise the
 * database does not keep. An empty list if it no longer parses.
 */
function parseTools(stored: readonly McpTool[]): readonly McpTool[] {
  const parsed = mcpToolListSchema.safeParse(stored);
  return parsed.success ? parsed.data : [];
}

export async function listMcpServers(params: {
  readonly workspaceId: string;
}): Promise<readonly McpServerSummary[]> {
  const rows = await getDb()
    .select({
      id: schema.mcpServer.id,
      name: schema.mcpServer.name,
      url: schema.mcpServer.url,
      authHeaderName: schema.mcpServer.authHeaderName,
      authDisplayHint: schema.mcpServer.authDisplayHint,
      tools: schema.mcpServer.tools,
      toolsRefreshedAt: schema.mcpServer.toolsRefreshedAt,
      lastErrorMessage: schema.mcpServer.lastErrorMessage,
    })
    .from(schema.mcpServer)
    .where(eq(schema.mcpServer.workspaceId, params.workspaceId))
    .orderBy(schema.mcpServer.name);

  return rows.map((row) => ({ ...row, tools: parseTools(row.tools) }));
}

/** The encrypted header columns for a secret, or all null to clear one. */
function authColumns(auth: McpServerAuth | null): Result<{
  readonly authHeaderName: string | null;
  readonly authCiphertext: string | null;
  readonly authIv: string | null;
  readonly authTag: string | null;
  readonly authWrappedDataKey: string | null;
  readonly authKeyVersion: string | null;
  readonly authDisplayHint: string | null;
}> {
  if (auth === null) {
    return ok({
      authHeaderName: null,
      authCiphertext: null,
      authIv: null,
      authTag: null,
      authWrappedDataKey: null,
      authKeyVersion: null,
      authDisplayHint: null,
    });
  }
  const encrypted = encryptCredential({ value: auth.value });
  if (!encrypted.ok) return encrypted;
  return ok({
    authHeaderName: auth.headerName,
    authCiphertext: encrypted.value.ciphertext,
    authIv: encrypted.value.iv,
    authTag: encrypted.value.authTag,
    authWrappedDataKey: encrypted.value.wrappedDataKey,
    authKeyVersion: encrypted.value.keyVersion,
    authDisplayHint: credentialHint(auth.value),
  });
}

function nameTaken(name: string) {
  return appError("invalid_input", `This workspace already has an MCP server called ${name}.`, {
    details: { field: "name" },
    retryable: false,
  });
}

/**
 * Adds a server with the tools its first connection listed.
 *
 * The caller connects first and stores only a server that answered, so the Tools page
 * never holds a server that has never worked.
 */
export async function createMcpServer(params: {
  readonly workspaceId: string;
  readonly name: string;
  readonly url: string;
  readonly auth: McpServerAuth | null;
  readonly tools: readonly McpTool[];
}): Promise<Result<{ readonly id: string }>> {
  const auth = authColumns(params.auth);
  if (!auth.ok) return auth;
  try {
    const rows = await getDb()
      .insert(schema.mcpServer)
      .values({
        workspaceId: params.workspaceId,
        name: params.name,
        url: params.url,
        ...auth.value,
        tools: [...params.tools],
        toolsRefreshedAt: new Date(),
        lastErrorMessage: null,
      })
      .returning({ id: schema.mcpServer.id });
    const row = rows[0];
    if (row === undefined) {
      return err(appError("internal", "The MCP server was not stored.", { retryable: true }));
    }
    return ok({ id: row.id });
  } catch (cause) {
    if (isUniqueViolation(cause, "mcp_server_workspace_name_key"))
      return err(nameTaken(params.name));
    throw new Error("Failed to store an MCP server", { cause });
  }
}

/** Records a refresh: the new tool list, or why the server could not be reached. */
export async function recordMcpRefresh(params: {
  readonly workspaceId: string;
  readonly id: string;
  readonly outcome:
    | { readonly ok: true; readonly tools: readonly McpTool[] }
    | { readonly ok: false; readonly message: string };
}): Promise<void> {
  const set = params.outcome.ok
    ? { tools: [...params.outcome.tools], toolsRefreshedAt: new Date(), lastErrorMessage: null }
    : { lastErrorMessage: params.outcome.message };
  await getDb()
    .update(schema.mcpServer)
    .set(set)
    .where(
      and(eq(schema.mcpServer.workspaceId, params.workspaceId), eq(schema.mcpServer.id, params.id)),
    );
}

/** Forgets a server and its secret. Returns whether a row matched. */
export async function deleteMcpServer(params: {
  readonly workspaceId: string;
  readonly id: string;
}): Promise<boolean> {
  const deleted = await getDb()
    .delete(schema.mcpServer)
    .where(
      and(eq(schema.mcpServer.workspaceId, params.workspaceId), eq(schema.mcpServer.id, params.id)),
    )
    .returning({ id: schema.mcpServer.id });
  return deleted.length > 0;
}

/**
 * The named servers with their secrets decrypted, for a call or a refresh.
 *
 * A server whose secret no longer decrypts is skipped rather than failing the call: the
 * agent loses that server's tools, and the caller still gets an agent.
 */
export async function getMcpServersForCall(params: {
  readonly workspaceId: string;
  readonly ids: readonly string[];
}): Promise<readonly McpServerForCall[]> {
  if (params.ids.length === 0) return [];
  const rows = await getDb()
    .select()
    .from(schema.mcpServer)
    .where(
      and(
        eq(schema.mcpServer.workspaceId, params.workspaceId),
        inArray(schema.mcpServer.id, [...params.ids]),
      ),
    );

  const servers: McpServerForCall[] = [];
  for (const row of rows) {
    const headers: Record<string, string> = {};
    if (
      row.authHeaderName !== null &&
      row.authCiphertext !== null &&
      row.authIv !== null &&
      row.authTag !== null &&
      row.authWrappedDataKey !== null &&
      row.authKeyVersion !== null
    ) {
      const decrypted = decryptCredential({
        ciphertext: row.authCiphertext,
        iv: row.authIv,
        authTag: row.authTag,
        wrappedDataKey: row.authWrappedDataKey,
        keyVersion: row.authKeyVersion,
      });
      const value = decrypted.ok ? decrypted.value["value"] : undefined;
      if (value === undefined) continue;
      headers[row.authHeaderName] = value;
    }
    servers.push({
      id: row.id,
      name: row.name,
      url: row.url,
      headers,
      tools: parseTools(row.tools),
    });
  }
  return servers;
}
