import { and, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import {
  appError,
  err,
  mcpToolListSchema,
  ok,
  type McpServerAuth,
  type McpTool,
  type Result,
} from "@voxai/core";
import { getDb, type DatabaseExecutor } from "./client";
import {
  credentialHint,
  decryptCredential,
  encryptCredential,
  type EncryptedCredential,
} from "./credentials";
import { isUniqueViolation } from "./errors";
import * as schema from "./schema";

/**
 * Reading and writing a workspace's MCP servers.
 *
 * The same rules as `credentials.ts`, for the same reasons: every query is scoped by
 * workspace in its own `where`, secrets are encrypted before they reach the database, and
 * the listing selects named safe columns so the ciphertext is never in scope to leak into
 * a page.
 *
 * A server is reached one of two ways. A header server sends a fixed secret, or nothing.
 * An OAuth server was signed in to, and its access token is renewed with the refresh
 * token when it is close to expiring; the renewal itself is the caller's, passed in as
 * `refresh`, because this package does not make HTTP requests.
 */

/** A server as the dashboard shows it. Never the secret. */
export type McpServerSummary = {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly authKind: "header" | "oauth";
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

/** How Bulbula identifies itself to a server's authorization server. */
export type McpOAuthClient = {
  readonly clientId: string;
  readonly clientSecret: string | null;
  readonly authMethod: "none" | "client_secret_post" | "client_secret_basic";
};

export type McpOAuthTokens = {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: Date | null;
};

/** Everything a stored sign-in holds: who Bulbula signed in as, where, and the tokens. */
export type McpOAuthGrant = {
  readonly client: McpOAuthClient;
  readonly tokenEndpoint: string;
  readonly resource: string;
  readonly tokens: McpOAuthTokens;
};

/** Renews a grant's tokens. A revoked grant is a `credential_missing` error. */
export type RefreshMcpOAuth = (grant: McpOAuthGrant) => Promise<Result<McpOAuthTokens>>;

/** Renewed when it has less than this left, so a call that starts has a token for its length. */
const RENEW_MARGIN_MS = 10 * 60 * 1000;

/** How long someone has to finish signing in before the attempt is refused. */
const FLOW_LIFETIME_MS = 15 * 60 * 1000;

/** What a signed-in server tells someone whose sign-in stopped working. */
const SIGN_IN_AGAIN = "The sign-in has expired or was revoked. Sign in again.";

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
      authKind: schema.mcpServer.authKind,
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

type AuthColumns = {
  readonly authKind: "header" | "oauth";
  readonly authHeaderName: string | null;
  readonly authCiphertext: string | null;
  readonly authIv: string | null;
  readonly authTag: string | null;
  readonly authWrappedDataKey: string | null;
  readonly authKeyVersion: string | null;
  readonly authDisplayHint: string | null;
  readonly oauthCiphertext: string | null;
  readonly oauthIv: string | null;
  readonly oauthTag: string | null;
  readonly oauthWrappedDataKey: string | null;
  readonly oauthKeyVersion: string | null;
  readonly oauthExpiresAt: Date | null;
};

const NO_AUTH: AuthColumns = {
  authKind: "header",
  authHeaderName: null,
  authCiphertext: null,
  authIv: null,
  authTag: null,
  authWrappedDataKey: null,
  authKeyVersion: null,
  authDisplayHint: null,
  oauthCiphertext: null,
  oauthIv: null,
  oauthTag: null,
  oauthWrappedDataKey: null,
  oauthKeyVersion: null,
  oauthExpiresAt: null,
};

/** The fields a grant is encrypted as. Optional ones are left out rather than empty. */
type GrantFields = {
  clientId: string;
  authMethod: McpOAuthClient["authMethod"];
  tokenEndpoint: string;
  resource: string;
  accessToken: string;
  clientSecret?: string;
  refreshToken?: string;
};

/** The fields a sign-in in progress is encrypted as. */
type FlowFields = {
  codeVerifier: string;
  clientId: string;
  authMethod: McpOAuthClient["authMethod"];
  tokenEndpoint: string;
  resource: string;
  clientSecret?: string;
};

function grantFields(grant: McpOAuthGrant): GrantFields {
  const fields: GrantFields = {
    clientId: grant.client.clientId,
    authMethod: grant.client.authMethod,
    tokenEndpoint: grant.tokenEndpoint,
    resource: grant.resource,
    accessToken: grant.tokens.accessToken,
  };
  if (grant.client.clientSecret !== null) fields.clientSecret = grant.client.clientSecret;
  if (grant.tokens.refreshToken !== null) fields.refreshToken = grant.tokens.refreshToken;
  return fields;
}

const storedGrantSchema = z.object({
  clientId: z.string(),
  clientSecret: z.string().optional(),
  authMethod: z.enum(["none", "client_secret_post", "client_secret_basic"]),
  tokenEndpoint: z.string(),
  resource: z.string(),
  accessToken: z.string(),
  refreshToken: z.string().optional(),
});

/** The OAuth columns for a grant. */
function oauthColumns(grant: McpOAuthGrant): Result<AuthColumns> {
  const encrypted = encryptCredential(grantFields(grant));
  if (!encrypted.ok) return encrypted;
  return ok({
    ...NO_AUTH,
    authKind: "oauth",
    oauthCiphertext: encrypted.value.ciphertext,
    oauthIv: encrypted.value.iv,
    oauthTag: encrypted.value.authTag,
    oauthWrappedDataKey: encrypted.value.wrappedDataKey,
    oauthKeyVersion: encrypted.value.keyVersion,
    oauthExpiresAt: grant.tokens.expiresAt,
  });
}

/** The header columns for a secret, or no auth at all. */
function headerColumns(auth: McpServerAuth | null): Result<AuthColumns> {
  if (auth === null) return ok(NO_AUTH);
  const encrypted = encryptCredential({ value: auth.value });
  if (!encrypted.ok) return encrypted;
  return ok({
    ...NO_AUTH,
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

/** How a new server is signed in to: a header (or none), or an OAuth grant. */
export type NewMcpServerAuth =
  | { readonly kind: "header"; readonly auth: McpServerAuth | null }
  | { readonly kind: "oauth"; readonly grant: McpOAuthGrant };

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
  readonly auth: NewMcpServerAuth;
  readonly tools: readonly McpTool[];
}): Promise<Result<{ readonly id: string }>> {
  const auth =
    params.auth.kind === "oauth"
      ? oauthColumns(params.auth.grant)
      : headerColumns(params.auth.auth);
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

/**
 * Replaces a server's sign-in after someone signs in again, with the tools the new
 * sign-in can see. Returns whether a row matched.
 */
export async function replaceMcpOAuthGrant(params: {
  readonly workspaceId: string;
  readonly id: string;
  readonly grant: McpOAuthGrant;
  readonly tools: readonly McpTool[];
}): Promise<Result<boolean>> {
  const auth = oauthColumns(params.grant);
  if (!auth.ok) return auth;
  const updated = await getDb()
    .update(schema.mcpServer)
    .set({
      ...auth.value,
      tools: [...params.tools],
      toolsRefreshedAt: new Date(),
      lastErrorMessage: null,
    })
    .where(
      and(eq(schema.mcpServer.workspaceId, params.workspaceId), eq(schema.mcpServer.id, params.id)),
    )
    .returning({ id: schema.mcpServer.id });
  return ok(updated.length > 0);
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

type McpServerRow = typeof schema.mcpServer.$inferSelect;

/** The five envelope columns, or undefined when any is missing. */
function envelope(
  ciphertext: string | null,
  iv: string | null,
  authTag: string | null,
  wrappedDataKey: string | null,
  keyVersion: string | null,
): EncryptedCredential | undefined {
  if (
    ciphertext === null ||
    iv === null ||
    authTag === null ||
    wrappedDataKey === null ||
    keyVersion === null
  ) {
    return undefined;
  }
  return { ciphertext, iv, authTag, wrappedDataKey, keyVersion };
}

/** A row's stored grant, or undefined when it has none or it no longer decrypts. */
function storedGrant(row: McpServerRow): McpOAuthGrant | undefined {
  const sealed = envelope(
    row.oauthCiphertext,
    row.oauthIv,
    row.oauthTag,
    row.oauthWrappedDataKey,
    row.oauthKeyVersion,
  );
  if (sealed === undefined) return undefined;
  const decrypted = decryptCredential(sealed);
  if (!decrypted.ok) return undefined;
  const parsed = storedGrantSchema.safeParse(decrypted.value);
  if (!parsed.success) return undefined;
  return {
    client: {
      clientId: parsed.data.clientId,
      clientSecret: parsed.data.clientSecret ?? null,
      authMethod: parsed.data.authMethod,
    },
    tokenEndpoint: parsed.data.tokenEndpoint,
    resource: parsed.data.resource,
    tokens: {
      accessToken: parsed.data.accessToken,
      refreshToken: parsed.data.refreshToken ?? null,
      expiresAt: row.oauthExpiresAt,
    },
  };
}

function isDueForRenewal(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && expiresAt.getTime() - now.getTime() < RENEW_MARGIN_MS;
}

/**
 * A grant's current access token, renewed first when it is close to expiring.
 *
 * The renewal runs under a row lock, so two calls starting together renew once: the
 * second waits, then finds the token the first stored. That matters for a server that
 * rotates refresh tokens, where the second renewal would present a spent one and lose
 * the sign-in. Undefined when the grant is gone, with the reason recorded on the row.
 */
async function currentAccessToken(
  row: McpServerRow,
  refresh: RefreshMcpOAuth | undefined,
  now: Date,
): Promise<string | undefined> {
  const grant = storedGrant(row);
  if (grant === undefined) return undefined;
  if (!isDueForRenewal(grant.tokens.expiresAt, now) || refresh === undefined) {
    return grant.tokens.accessToken;
  }
  if (grant.tokens.refreshToken === null) {
    // Nothing to renew with. An expired token is refused by the server, which says so.
    return grant.tokens.accessToken;
  }

  return getDb().transaction(async (tx: DatabaseExecutor) => {
    const [locked] = await tx
      .select()
      .from(schema.mcpServer)
      .where(eq(schema.mcpServer.id, row.id))
      .for("update");
    const latest = locked === undefined ? undefined : storedGrant(locked);
    if (latest === undefined) return undefined;
    if (!isDueForRenewal(latest.tokens.expiresAt, now)) return latest.tokens.accessToken;

    const renewed = await refresh(latest);
    if (!renewed.ok) {
      const revoked = renewed.error.code === "credential_missing";
      await tx
        .update(schema.mcpServer)
        .set({ lastErrorMessage: revoked ? SIGN_IN_AGAIN : renewed.error.message })
        .where(eq(schema.mcpServer.id, row.id));
      // A transient failure keeps the old token, which may still have minutes left.
      return revoked ? undefined : latest.tokens.accessToken;
    }
    const columns = oauthColumns({ ...latest, tokens: renewed.value });
    if (!columns.ok) return latest.tokens.accessToken;
    await tx
      .update(schema.mcpServer)
      .set({ ...columns.value, lastErrorMessage: null })
      .where(eq(schema.mcpServer.id, row.id));
    return renewed.value.accessToken;
  });
}

/** A server about to be signed in to again. */
export type McpServerSignIn = {
  readonly name: string;
  readonly url: string;
  /** The client its last sign-in used, or null for a server that never had one. */
  readonly client: McpOAuthClient | null;
};

/**
 * A server's name, URL and the client its last sign-in used, for signing in again. The
 * client is reused so an app the workspace registered (and its secret) is not asked for
 * twice. Undefined when the server is not in the workspace.
 */
export async function getMcpServerForSignIn(params: {
  readonly workspaceId: string;
  readonly id: string;
}): Promise<McpServerSignIn | undefined> {
  const [row] = await getDb()
    .select()
    .from(schema.mcpServer)
    .where(
      and(eq(schema.mcpServer.workspaceId, params.workspaceId), eq(schema.mcpServer.id, params.id)),
    );
  if (row === undefined) return undefined;
  return { name: row.name, url: row.url, client: storedGrant(row)?.client ?? null };
}

/** A header server's secret header, or undefined when it has one that no longer decrypts. */
function secretHeader(row: McpServerRow): Readonly<Record<string, string>> | undefined {
  if (row.authHeaderName === null) return {};
  const sealed = envelope(
    row.authCiphertext,
    row.authIv,
    row.authTag,
    row.authWrappedDataKey,
    row.authKeyVersion,
  );
  if (sealed === undefined) return {};
  const decrypted = decryptCredential(sealed);
  const value = decrypted.ok ? decrypted.value["value"] : undefined;
  return value === undefined ? undefined : { [row.authHeaderName]: value };
}

/**
 * The named servers with their secrets decrypted, for a call or a refresh.
 *
 * An OAuth server's token is renewed first when `refresh` is given and it is close to
 * expiring. A server whose secret no longer decrypts, or whose sign-in was revoked, is
 * skipped rather than failing the call: the agent loses that server's tools, and the
 * caller still gets an agent.
 */
export async function getMcpServersForCall(params: {
  readonly workspaceId: string;
  readonly ids: readonly string[];
  readonly refresh?: RefreshMcpOAuth;
  readonly now?: Date;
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

  const now = params.now ?? new Date();
  const resolved = await Promise.all(
    rows.map(async (row): Promise<McpServerForCall | undefined> => {
      let headers: Readonly<Record<string, string>> | undefined;
      if (row.authKind === "oauth") {
        const token = await currentAccessToken(row, params.refresh, now);
        headers = token === undefined ? undefined : { authorization: `Bearer ${token}` };
      } else {
        headers = secretHeader(row);
      }
      if (headers === undefined) return undefined;
      return { id: row.id, name: row.name, url: row.url, headers, tools: parseTools(row.tools) };
    }),
  );
  return resolved.filter((server) => server !== undefined);
}

// ------------------------------------------------------------- sign-in flows

/** A sign-in waiting for its callback: what the code exchange needs. */
export type McpOAuthFlow = {
  readonly workspaceId: string;
  /** The server being signed in to again, or null for a new one. */
  readonly serverId: string | null;
  readonly name: string;
  readonly url: string;
  readonly codeVerifier: string;
  readonly client: McpOAuthClient;
  readonly tokenEndpoint: string;
  readonly resource: string;
};

const storedFlowSchema = z.object({
  codeVerifier: z.string(),
  clientId: z.string(),
  clientSecret: z.string().optional(),
  authMethod: z.enum(["none", "client_secret_post", "client_secret_basic"]),
  tokenEndpoint: z.string(),
  resource: z.string(),
});

/** Remembers a sign-in under its `state`, and clears out ones nobody finished. */
export async function createMcpOAuthFlow(
  params: McpOAuthFlow & { readonly state: string; readonly now?: Date },
): Promise<Result<void>> {
  const fields: FlowFields = {
    codeVerifier: params.codeVerifier,
    clientId: params.client.clientId,
    authMethod: params.client.authMethod,
    tokenEndpoint: params.tokenEndpoint,
    resource: params.resource,
  };
  if (params.client.clientSecret !== null) fields.clientSecret = params.client.clientSecret;
  const encrypted = encryptCredential(fields);
  if (!encrypted.ok) return encrypted;

  const now = params.now ?? new Date();
  const db = getDb();
  await db.delete(schema.mcpOAuthFlow).where(lt(schema.mcpOAuthFlow.expiresAt, now));
  await db.insert(schema.mcpOAuthFlow).values({
    state: params.state,
    workspaceId: params.workspaceId,
    serverId: params.serverId,
    name: params.name,
    url: params.url,
    ...encrypted.value,
    expiresAt: new Date(now.getTime() + FLOW_LIFETIME_MS),
  });
  return ok(undefined);
}

/**
 * Takes the sign-in a callback's `state` names, deleting it so a code is exchanged once.
 *
 * Scoped by workspace: a callback reached in another workspace's session finds nothing,
 * so one admin cannot finish a sign-in another started.
 */
export async function takeMcpOAuthFlow(params: {
  readonly workspaceId: string;
  readonly state: string;
  readonly now?: Date;
}): Promise<Result<McpOAuthFlow>> {
  const [row] = await getDb()
    .delete(schema.mcpOAuthFlow)
    .where(
      and(
        eq(schema.mcpOAuthFlow.workspaceId, params.workspaceId),
        eq(schema.mcpOAuthFlow.state, params.state),
      ),
    )
    .returning();
  const expired = appError(
    "invalid_input",
    "This sign-in has expired or was already used. Start it again.",
    { retryable: false },
  );
  if (row === undefined) return err(expired);
  if (row.expiresAt.getTime() < (params.now ?? new Date()).getTime()) return err(expired);

  const decrypted = decryptCredential({
    ciphertext: row.ciphertext,
    iv: row.iv,
    authTag: row.authTag,
    wrappedDataKey: row.wrappedDataKey,
    keyVersion: row.keyVersion,
  });
  if (!decrypted.ok) return decrypted;
  const parsed = storedFlowSchema.safeParse(decrypted.value);
  if (!parsed.success) return err(expired);
  return ok({
    workspaceId: row.workspaceId,
    serverId: row.serverId,
    name: row.name,
    url: row.url,
    codeVerifier: parsed.data.codeVerifier,
    client: {
      clientId: parsed.data.clientId,
      clientSecret: parsed.data.clientSecret ?? null,
      authMethod: parsed.data.authMethod,
    },
    tokenEndpoint: parsed.data.tokenEndpoint,
    resource: parsed.data.resource,
  });
}
