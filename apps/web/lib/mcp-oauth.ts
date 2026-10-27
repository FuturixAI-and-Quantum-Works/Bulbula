import { appError, err, ok, type McpTool, type Result } from "@voxai/core";
import {
  createMcpOAuthFlow,
  createMcpServer,
  replaceMcpOAuthGrant,
  takeMcpOAuthFlow,
  type McpOAuthClient,
} from "@voxai/db";
import {
  authorizationUrl,
  discoverMcpAuthorization,
  exchangeCode,
  guardedMcpTransport,
  guardedOAuthHttp,
  oauthState,
  openMcpSession,
  pkcePair,
  registerClient,
  secretAuthMethod,
  type McpAuthorization,
} from "@voxai/providers";
import { serverEnv } from "./env";

/**
 * Signing a workspace in to an MCP server with OAuth, from the Tools page.
 *
 * `startMcpSignIn` finds out how the server signs in, identifies Bulbula to it, remembers
 * the attempt, and returns the URL to send the person to. The server sends them back to
 * `/api/mcp/oauth/callback`, which calls `finishMcpSignIn` to swap the code for tokens,
 * list the server's tools with them, and store the server.
 *
 * Server-only, and not a `"use server"` file, for the reason `action.ts` gives.
 */

/** How long the dashboard waits on a server while someone watches a spinner. */
const CONNECT_TIMEOUT_MS = 8_000;

function outbound() {
  return { allowsPrivateNetworks: serverEnv().OUTBOUND_ALLOW_PRIVATE_NETWORKS };
}

/** Where servers send the person back to. Registered with every client Bulbula uses. */
export function mcpRedirectUri(): string {
  return new URL("/api/mcp/oauth/callback", serverEnv().APP_URL).toString();
}

/**
 * The URL that is Bulbula's client ID with a server that accepts client ID metadata
 * documents, or null when the app is not on HTTPS, where a server would refuse it.
 */
export function clientMetadataUrl(): string | null {
  const url = new URL("/api/mcp/oauth/client", serverEnv().APP_URL);
  return url.protocol === "https:" ? url.toString() : null;
}

/** The document served at `clientMetadataUrl`, describing Bulbula to a server. */
export type ClientMetadataDocument = {
  readonly client_id: string;
  readonly client_name: string;
  readonly client_uri: string;
  readonly redirect_uris: readonly string[];
  readonly grant_types: readonly string[];
  readonly response_types: readonly string[];
  readonly token_endpoint_auth_method: "none";
};

export function clientMetadataDocument(): ClientMetadataDocument | null {
  const clientId = clientMetadataUrl();
  if (clientId === null) return null;
  return {
    client_id: clientId,
    client_name: "Bulbula",
    client_uri: new URL(serverEnv().APP_URL).origin,
    redirect_uris: [mcpRedirectUri()],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/** Connects with the given headers and lists the server's tools. */
export async function listServerTools(params: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}): Promise<Result<readonly McpTool[]>> {
  const session = await openMcpSession({
    url: params.url,
    headers: params.headers,
    transport: guardedMcpTransport(outbound()),
    timeoutMs: CONNECT_TIMEOUT_MS,
    signal: undefined,
  });
  if (!session.ok) return session;
  const tools = await session.value.listTools({ timeoutMs: CONNECT_TIMEOUT_MS, signal: undefined });
  await session.value.close();
  return tools;
}

/** An app the workspace registered with the server itself, as the form gives it. */
export type ManualClient = { readonly clientId: string; readonly clientSecret: string };

export type McpSignInStart =
  /** The server needs no sign-in; the caller adds it as an open server. */
  | { readonly kind: "open" }
  | { readonly kind: "redirect"; readonly url: string }
  /** The server lets no app identify itself, so the workspace must register one. */
  | { readonly kind: "needs_client" };

/**
 * The client to sign in as: one the workspace gave, then one a server signed in to before
 * used, then a client ID metadata document, then dynamic registration.
 */
async function chooseClient(
  authorization: McpAuthorization,
  manual: ManualClient | null,
  previous: McpOAuthClient | null,
): Promise<Result<McpOAuthClient | null>> {
  if (manual !== null) {
    return ok({
      clientId: manual.clientId,
      clientSecret: manual.clientSecret === "" ? null : manual.clientSecret,
      authMethod: manual.clientSecret === "" ? "none" : secretAuthMethod(authorization),
    });
  }
  if (previous !== null) return ok(previous);
  const metadataUrl = clientMetadataUrl();
  if (authorization.supportsClientIdMetadata && metadataUrl !== null) {
    return ok({ clientId: metadataUrl, clientSecret: null, authMethod: "none" });
  }
  if (authorization.registrationEndpoint !== null) {
    return registerClient({
      authorization,
      redirectUri: mcpRedirectUri(),
      clientName: "Bulbula",
      clientUri: new URL(serverEnv().APP_URL).origin,
      http: guardedOAuthHttp(outbound()),
    });
  }
  return ok(null);
}

export async function startMcpSignIn(params: {
  readonly workspaceId: string;
  /** The server being signed in to again, or null for a new one. */
  readonly serverId: string | null;
  readonly name: string;
  readonly url: string;
  readonly manualClient: ManualClient | null;
  readonly previousClient: McpOAuthClient | null;
}): Promise<Result<McpSignInStart>> {
  const discovered = await discoverMcpAuthorization({
    serverUrl: params.url,
    http: guardedOAuthHttp(outbound()),
  });
  if (!discovered.ok) return discovered;
  if (discovered.value.kind === "open") return ok({ kind: "open" });
  const { authorization } = discovered.value;

  const client = await chooseClient(authorization, params.manualClient, params.previousClient);
  if (!client.ok) return client;
  if (client.value === null) return ok({ kind: "needs_client" });

  const pkce = pkcePair();
  const state = oauthState();
  const remembered = await createMcpOAuthFlow({
    state,
    workspaceId: params.workspaceId,
    serverId: params.serverId,
    name: params.name,
    url: params.url,
    codeVerifier: pkce.verifier,
    client: client.value,
    tokenEndpoint: authorization.tokenEndpoint,
    resource: authorization.resource,
  });
  if (!remembered.ok) return remembered;

  return ok({
    kind: "redirect",
    url: authorizationUrl({
      authorization,
      clientId: client.value.clientId,
      redirectUri: mcpRedirectUri(),
      state,
      codeChallenge: pkce.challenge,
    }),
  });
}

/** A finished sign-in: which server, and how many tools it offers. */
export type McpSignInFinish = { readonly name: string; readonly toolCount: number };

/**
 * Completes the sign-in a callback's `state` names: swaps the code, lists the tools with
 * the new token, and stores the server, or replaces the sign-in of the one it names.
 */
export async function finishMcpSignIn(params: {
  readonly workspaceId: string;
  readonly state: string;
  readonly code: string;
}): Promise<Result<McpSignInFinish>> {
  const flow = await takeMcpOAuthFlow({ workspaceId: params.workspaceId, state: params.state });
  if (!flow.ok) return flow;
  const { name, url, client, tokenEndpoint, resource, serverId } = flow.value;

  const tokens = await exchangeCode({
    tokenEndpoint,
    client,
    code: params.code,
    codeVerifier: flow.value.codeVerifier,
    redirectUri: mcpRedirectUri(),
    resource,
    http: guardedOAuthHttp(outbound()),
  });
  if (!tokens.ok) return tokens;

  const tools = await listServerTools({
    url,
    headers: { authorization: `Bearer ${tokens.value.accessToken}` },
  });
  if (!tools.ok) return tools;

  const grant = { client, tokenEndpoint, resource, tokens: tokens.value };
  if (serverId !== null) {
    const replaced = await replaceMcpOAuthGrant({
      workspaceId: params.workspaceId,
      id: serverId,
      grant,
      tools: tools.value,
    });
    if (!replaced.ok) return replaced;
    if (!replaced.value) {
      return err(
        appError("not_found", "That MCP server was removed while you were signing in.", {
          retryable: false,
        }),
      );
    }
  } else {
    const created = await createMcpServer({
      workspaceId: params.workspaceId,
      name,
      url,
      auth: { kind: "oauth", grant },
      tools: tools.value,
    });
    if (!created.ok) return created;
  }
  return ok({ name, toolCount: tools.value.length });
}
