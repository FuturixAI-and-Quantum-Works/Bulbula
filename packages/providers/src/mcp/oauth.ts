import { createHash, randomBytes } from "node:crypto";
import { appError, err, ok, type AppError, type Result } from "@voxai/core";
import { z } from "zod";
import { guardedFetch, type OutboundPolicy } from "../outbound/guarded-fetch";
import { MCP_PROTOCOL_VERSION } from "./client";

/**
 * Signing in to a remote MCP server with OAuth, as the MCP authorization specification
 * (2025-06-18, with the 2025-11-25 client ID metadata documents) describes it.
 *
 * The steps, in the order a connection takes them:
 *
 * 1. `discoverMcpAuthorization` asks the server for its tools with no token. A server that
 *    needs one answers 401 and names its protected resource metadata (RFC 9728), which
 *    names its authorization server, whose metadata (RFC 8414) names the endpoints.
 * 2. The client is identified one of three ways, in order of preference: an app the
 *    workspace registered itself (HubSpot needs one), a client ID metadata document Bulbula
 *    hosts, or dynamic client registration (RFC 7591).
 * 3. `authorizationUrl` sends the person to sign in, with PKCE and the `resource`
 *    parameter (RFC 8707) so the token is minted for this server only.
 * 4. `exchangeCode` swaps the code for tokens, and `refreshTokens` renews them.
 *
 * Hand-written like the rest of this package rather than taken from the SDK: every URL
 * here comes from a server's own metadata, which a tenant controls, so every request goes
 * through `guardedFetch` and cannot reach Bulbula's own network.
 */

/** One HTTP exchange, injectable so tests never touch the network. */
export type OAuthHttpRequest = {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
};

export type OAuthHttpResponse = {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
};

export type OAuthHttp = (request: OAuthHttpRequest) => Promise<Result<OAuthHttpResponse>>;

const OAUTH_TIMEOUT_MS = 8_000;
const MAX_OAUTH_RESPONSE_BYTES = 256 * 1024;

type GuardedRequestDraft = {
  -readonly [Key in keyof Parameters<typeof guardedFetch>[0]]: Parameters<
    typeof guardedFetch
  >[0][Key];
};

/** The production transport: `guardedFetch`, with metadata redirects followed for GETs. */
export function guardedOAuthHttp(policy: OutboundPolicy): OAuthHttp {
  return async (request) => {
    const guarded: GuardedRequestDraft = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      timeoutMs: OAUTH_TIMEOUT_MS,
      maxBytes: MAX_OAUTH_RESPONSE_BYTES,
      maxRedirects: request.method === "GET" ? 3 : 0,
      policy,
    };
    if (request.body !== undefined) guarded.body = request.body;
    const response = await guardedFetch(guarded);
    if (!response.ok) return response;
    return ok({
      status: response.value.status,
      headers: response.value.headers,
      text: new TextDecoder().decode(response.value.bytes),
    });
  };
}

function oauthError(message: string, retryable = false): AppError {
  return appError("provider_error", message, { details: { provider: "mcp-oauth" }, retryable });
}

/** HTTPS, or plain HTTP on localhost for a self-hosted server. Endpoints get the same rule. */
function isAcceptableEndpoint(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

const endpointSchema = z.string().refine(isAcceptableEndpoint);

// ------------------------------------------------------------------ discovery

const protectedResourceSchema = z.object({
  resource: z.string().optional(),
  authorization_servers: z.array(z.string()).optional(),
  scopes_supported: z.array(z.string()).optional(),
});

const authorizationServerSchema = z.object({
  issuer: z.string().optional(),
  authorization_endpoint: endpointSchema,
  token_endpoint: endpointSchema,
  registration_endpoint: endpointSchema.optional(),
  scopes_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  client_id_metadata_document_supported: z.boolean().optional(),
});

/** What a connection needs to know about a server's sign-in, from its metadata. */
export type McpAuthorization = {
  /** The `resource` the token is requested for: the server's canonical URL. */
  readonly resource: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  /** Null when the server does not offer dynamic client registration. */
  readonly registrationEndpoint: string | null;
  /** The scope to ask for, or null to let the server decide. */
  readonly scope: string | null;
  readonly supportsClientIdMetadata: boolean;
  readonly tokenEndpointAuthMethods: readonly string[];
};

export type McpAuthDiscovery =
  { readonly kind: "open" } | { readonly kind: "oauth"; readonly authorization: McpAuthorization };

/** The parameters of a `WWW-Authenticate: Bearer …` header. */
export function bearerChallenge(header: string | null): ReadonlyMap<string, string> {
  const params = new Map<string, string>();
  if (header === null) return params;
  for (const match of header.matchAll(/([a-zA-Z_]+)=(?:"([^"]*)"|([^\s,]+))/g)) {
    const key = match[1];
    const value = match[2] ?? match[3];
    if (key !== undefined && value !== undefined) params.set(key.toLowerCase(), value);
  }
  return params;
}

/** The server's URL without its fragment: the canonical resource identifier. */
function canonicalResource(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.hash = "";
  return url.toString();
}

/** RFC 9728 and RFC 8414 put the well-known segment between the origin and the path. */
function wellKnown(base: string, suffix: string): readonly string[] {
  const url = new URL(base);
  const path = url.pathname.replace(/\/$/, "");
  const atRoot = `${url.origin}/.well-known/${suffix}`;
  return path === "" ? [atRoot] : [`${url.origin}/.well-known/${suffix}${path}`, atRoot];
}

async function getJson<T>(
  http: OAuthHttp,
  url: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  const response = await http({
    url,
    method: "GET",
    headers: { accept: "application/json", "mcp-protocol-version": MCP_PROTOCOL_VERSION },
  });
  if (!response.ok || response.value.status !== 200) return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(response.value.text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function firstJson<T>(
  http: OAuthHttp,
  urls: readonly string[],
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  for (const url of urls) {
    // eslint-disable-next-line no-await-in-loop -- tried in order; the first answer wins
    const found = await getJson(http, url, schema);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The places an issuer's metadata may be, in the order the specification lists them. */
function authorizationServerUrls(issuer: string): readonly string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/$/, "");
  if (path === "") {
    return [
      `${url.origin}/.well-known/oauth-authorization-server`,
      `${url.origin}/.well-known/openid-configuration`,
    ];
  }
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

/**
 * Finds out whether a server needs a sign-in and, if so, where.
 *
 * Asks with an unauthenticated `initialize`: a 2xx means the server is open, a 401 starts
 * discovery from the challenge it carries. A server with no protected resource metadata
 * is treated as its own authorization server, as the 2025-03-26 revision had it.
 */
export async function discoverMcpAuthorization(params: {
  readonly serverUrl: string;
  readonly http: OAuthHttp;
}): Promise<Result<McpAuthDiscovery>> {
  const probe = await params.http({
    url: params.serverUrl,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "Bulbula", version: "0.1.0" },
      },
    }),
  });
  if (!probe.ok) return probe;
  const { status, headers } = probe.value;
  if (status >= 200 && status < 300) return ok({ kind: "open" });
  if (status !== 401) {
    return err(oauthError(`The MCP server returned ${status} before sign-in.`, status >= 500));
  }

  const challenge = bearerChallenge(headers.get("www-authenticate"));
  const metadataUrl = challenge.get("resource_metadata");
  const resourceUrls = [
    ...(metadataUrl !== undefined && isAcceptableEndpoint(metadataUrl) ? [metadataUrl] : []),
    ...wellKnown(params.serverUrl, "oauth-protected-resource"),
  ];
  const resourceMetadata = await firstJson(params.http, resourceUrls, protectedResourceSchema);

  const serverOrigin = new URL(params.serverUrl).origin;
  const issuer = resourceMetadata?.authorization_servers?.[0] ?? serverOrigin;
  if (!isAcceptableEndpoint(issuer)) {
    return err(oauthError("The MCP server names an authorization server Bulbula cannot use."));
  }
  const server = await firstJson(
    params.http,
    authorizationServerUrls(issuer),
    authorizationServerSchema,
  );
  if (server === undefined) {
    return err(
      oauthError("The MCP server asks for a sign-in, but its sign-in service could not be found."),
    );
  }

  // A resource from another origin is not this server's to claim, so the URL stands.
  const declared = resourceMetadata?.resource;
  const resource =
    declared !== undefined && URL.canParse(declared) && new URL(declared).origin === serverOrigin
      ? declared
      : canonicalResource(params.serverUrl);
  const scopes = challenge.get("scope") ?? resourceMetadata?.scopes_supported?.join(" ") ?? null;

  return ok({
    kind: "oauth",
    authorization: {
      resource,
      authorizationEndpoint: server.authorization_endpoint,
      tokenEndpoint: server.token_endpoint,
      registrationEndpoint: server.registration_endpoint ?? null,
      scope: scopes === "" ? null : scopes,
      supportsClientIdMetadata: server.client_id_metadata_document_supported === true,
      tokenEndpointAuthMethods: server.token_endpoint_auth_methods_supported ?? [],
    },
  });
}

// --------------------------------------------------------------------- client

/** How Bulbula identifies itself to an authorization server. */
export type OAuthClient = {
  readonly clientId: string;
  /** Null for a public client, which proves itself with PKCE alone. */
  readonly clientSecret: string | null;
  readonly authMethod: "none" | "client_secret_post" | "client_secret_basic";
};

/**
 * The auth method for a client with a secret the workspace typed in: the body when the
 * server lists it, since some servers reject a Basic header, and Basic otherwise, as the
 * OAuth default.
 */
export function secretAuthMethod(
  authorization: McpAuthorization,
): "client_secret_post" | "client_secret_basic" {
  return authorization.tokenEndpointAuthMethods.includes("client_secret_post")
    ? "client_secret_post"
    : "client_secret_basic";
}

const registrationSchema = z.object({
  client_id: z.string().min(1),
  client_secret: z.string().min(1).optional(),
  token_endpoint_auth_method: z.string().optional(),
});

/** The client metadata a registration sends. Mutable so `scope` is added only when known. */
type RegistrationRequest = {
  client_name: string;
  client_uri: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none";
  scope?: string;
};

/** Registers Bulbula with the server's authorization server (RFC 7591). */
export async function registerClient(params: {
  readonly authorization: McpAuthorization;
  readonly redirectUri: string;
  readonly clientName: string;
  readonly clientUri: string;
  readonly http: OAuthHttp;
}): Promise<Result<OAuthClient>> {
  const endpoint = params.authorization.registrationEndpoint;
  if (endpoint === null) {
    return err(oauthError("This server does not let apps register themselves."));
  }
  const metadata: RegistrationRequest = {
    client_name: params.clientName,
    client_uri: params.clientUri,
    redirect_uris: [params.redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
  if (params.authorization.scope !== null) metadata.scope = params.authorization.scope;
  const response = await params.http({
    url: endpoint,
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(metadata),
  });
  if (!response.ok) return response;
  if (response.value.status !== 200 && response.value.status !== 201) {
    return err(oauthError(`The server refused to register Bulbula (${response.value.status}).`));
  }
  let body: z.infer<typeof registrationSchema>;
  try {
    const parsed = registrationSchema.safeParse(JSON.parse(response.value.text));
    if (!parsed.success) return err(oauthError("The server's registration answer was not valid."));
    body = parsed.data;
  } catch {
    return err(oauthError("The server's registration answer was not valid."));
  }
  const secret = body.client_secret ?? null;
  const method = body.token_endpoint_auth_method;
  return ok({
    clientId: body.client_id,
    clientSecret: secret,
    authMethod:
      secret === null
        ? "none"
        : method === "client_secret_post"
          ? "client_secret_post"
          : "client_secret_basic",
  });
}

// ------------------------------------------------------------- authorization

export type PkcePair = { readonly verifier: string; readonly challenge: string };

/** A PKCE verifier and its S256 challenge (RFC 7636). */
export function pkcePair(): PkcePair {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/** An unguessable `state`, which the callback matches to the sign-in it started. */
export function oauthState(): string {
  return randomBytes(32).toString("base64url");
}

/** Where to send the person to sign in. */
export function authorizationUrl(params: {
  readonly authorization: McpAuthorization;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
}): string {
  const url = new URL(params.authorization.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", params.authorization.resource);
  if (params.authorization.scope !== null) {
    url.searchParams.set("scope", params.authorization.scope);
  }
  return url.toString();
}

// --------------------------------------------------------------------- tokens

export type OAuthTokens = {
  readonly accessToken: string;
  /** Null when the server issues none, so the person signs in again once it expires. */
  readonly refreshToken: string | null;
  /** Null when the server does not say. */
  readonly expiresAt: Date | null;
};

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.coerce.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
});

const tokenErrorSchema = z.object({
  error: z.string(),
  error_description: z.string().optional(),
});

/** A token request's headers. Mutable so a Basic credential is added only when used. */
type TokenRequestHeaders = {
  "content-type": string;
  accept: string;
  authorization?: string;
};

/** Whether a refresh failed because the grant is gone, so only a new sign-in helps. */
export function isGrantRevoked(error: AppError): boolean {
  return error.code === "credential_missing";
}

async function requestTokens(params: {
  readonly tokenEndpoint: string;
  readonly client: OAuthClient;
  readonly grant: Readonly<Record<string, string>>;
  readonly http: OAuthHttp;
  readonly now: Date;
}): Promise<Result<OAuthTokens>> {
  const form = new URLSearchParams(params.grant);
  const headers: TokenRequestHeaders = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json",
  };
  const { client } = params;
  if (client.authMethod === "client_secret_basic" && client.clientSecret !== null) {
    // RFC 6749 §2.3.1: each part is form-encoded before the two are joined.
    const user = encodeURIComponent(client.clientId);
    const pass = encodeURIComponent(client.clientSecret);
    headers.authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  } else {
    form.set("client_id", client.clientId);
    if (client.authMethod === "client_secret_post" && client.clientSecret !== null) {
      form.set("client_secret", client.clientSecret);
    }
  }

  const response = await params.http({
    url: params.tokenEndpoint,
    method: "POST",
    headers,
    body: form.toString(),
  });
  if (!response.ok) return response;

  let body: unknown;
  try {
    body = JSON.parse(response.value.text);
  } catch {
    return err(oauthError(`The sign-in service answered ${response.value.status}.`));
  }
  if (response.value.status !== 200) {
    const failure = tokenErrorSchema.safeParse(body);
    const reason = failure.success
      ? (failure.data.error_description ?? failure.data.error)
      : `status ${response.value.status}`;
    // `invalid_grant` is a revoked or expired grant: retrying will not help.
    if (failure.success && failure.data.error === "invalid_grant") {
      return err(
        appError("credential_missing", `The sign-in has expired or was revoked: ${reason}`, {
          details: { provider: "mcp-oauth" },
          retryable: false,
        }),
      );
    }
    return err(
      oauthError(
        `The sign-in service refused the request: ${reason}`,
        response.value.status >= 500,
      ),
    );
  }
  const tokens = tokenResponseSchema.safeParse(body);
  if (!tokens.success) return err(oauthError("The sign-in service's answer had no token."));
  if (tokens.data.token_type !== undefined && tokens.data.token_type.toLowerCase() !== "bearer") {
    return err(oauthError(`The sign-in service issued a ${tokens.data.token_type} token.`));
  }
  const expiresIn = tokens.data.expires_in;
  return ok({
    accessToken: tokens.data.access_token,
    refreshToken: tokens.data.refresh_token ?? null,
    expiresAt: expiresIn === undefined ? null : new Date(params.now.getTime() + expiresIn * 1000),
  });
}

/** Swaps the code the callback received for tokens. */
export async function exchangeCode(params: {
  readonly tokenEndpoint: string;
  readonly client: OAuthClient;
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly resource: string;
  readonly http: OAuthHttp;
  readonly now?: Date;
}): Promise<Result<OAuthTokens>> {
  const tokens = await requestTokens({
    tokenEndpoint: params.tokenEndpoint,
    client: params.client,
    grant: {
      grant_type: "authorization_code",
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      resource: params.resource,
    },
    http: params.http,
    now: params.now ?? new Date(),
  });
  return tokens;
}

/** A stored sign-in, as the database hands it to `oauthRefresher`. */
export type OAuthGrant = {
  readonly client: OAuthClient;
  readonly tokenEndpoint: string;
  readonly resource: string;
  readonly tokens: OAuthTokens;
};

/** Renews a stored sign-in's tokens over `http`, for `getMcpServersForCall`'s `refresh`. */
export function oauthRefresher(
  http: OAuthHttp,
): (grant: OAuthGrant) => Promise<Result<OAuthTokens>> {
  return async (grant) => {
    if (grant.tokens.refreshToken === null) {
      return err(
        appError("credential_missing", "The sign-in has expired and cannot be renewed.", {
          details: { provider: "mcp-oauth" },
          retryable: false,
        }),
      );
    }
    return refreshTokens({
      tokenEndpoint: grant.tokenEndpoint,
      client: grant.client,
      refreshToken: grant.tokens.refreshToken,
      resource: grant.resource,
      http,
    });
  };
}

/**
 * Renews an access token. A server that rotates refresh tokens sends a new one; one that
 * does not leaves the old one valid, so it is kept.
 */
export async function refreshTokens(params: {
  readonly tokenEndpoint: string;
  readonly client: OAuthClient;
  readonly refreshToken: string;
  readonly resource: string;
  readonly http: OAuthHttp;
  readonly now?: Date;
}): Promise<Result<OAuthTokens>> {
  const tokens = await requestTokens({
    tokenEndpoint: params.tokenEndpoint,
    client: params.client,
    grant: {
      grant_type: "refresh_token",
      refresh_token: params.refreshToken,
      resource: params.resource,
    },
    http: params.http,
    now: params.now ?? new Date(),
  });
  if (!tokens.ok) return tokens;
  const { accessToken, refreshToken, expiresAt } = tokens.value;
  return ok({ accessToken, refreshToken: refreshToken ?? params.refreshToken, expiresAt });
}
