import assert from "node:assert/strict";
import { test } from "node:test";
import { ok } from "@voxai/core";
import {
  authorizationUrl,
  bearerChallenge,
  discoverMcpAuthorization,
  exchangeCode,
  oauthRefresher,
  pkcePair,
  refreshTokens,
  registerClient,
  type McpAuthorization,
  type OAuthHttp,
  type OAuthHttpRequest,
} from "./oauth";

/**
 * The OAuth client against scripted servers: discovery from a 401, the fallbacks when
 * metadata is missing, registration, the authorization URL, and the token requests.
 */

type Route = { readonly status: number; readonly body?: string; readonly headers?: Headers };

/** An `OAuthHttp` answering by method and URL, recording every request. */
function fakeHttp(routes: ReadonlyMap<string, Route>) {
  const requests: OAuthHttpRequest[] = [];
  const http: OAuthHttp = async (request) => {
    requests.push(request);
    const route = routes.get(`${request.method} ${request.url}`) ?? { status: 404 };
    return ok({
      status: route.status,
      headers: route.headers ?? new Headers({ "content-type": "application/json" }),
      text: route.body ?? "",
    });
  };
  return { http, requests };
}

const AS_METADATA = JSON.stringify({
  issuer: "https://auth.example.com",
  authorization_endpoint: "https://auth.example.com/authorize",
  token_endpoint: "https://auth.example.com/token",
  registration_endpoint: "https://auth.example.com/register",
  token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
  client_id_metadata_document_supported: true,
});

const authorization: McpAuthorization = {
  resource: "https://mcp.example.com/mcp",
  authorizationEndpoint: "https://auth.example.com/authorize",
  tokenEndpoint: "https://auth.example.com/token",
  registrationEndpoint: "https://auth.example.com/register",
  scope: "crm.read",
  supportsClientIdMetadata: false,
  tokenEndpointAuthMethods: [],
};

test("reads the challenge's parameters, quoted or not", () => {
  const params = bearerChallenge(
    'Bearer error="invalid_token", resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource", scope=crm.read',
  );
  assert.equal(
    params.get("resource_metadata"),
    "https://mcp.example.com/.well-known/oauth-protected-resource",
  );
  assert.equal(params.get("scope"), "crm.read");
  assert.equal(bearerChallenge(null).size, 0);
});

test("a server that answers without a token needs no sign-in", async () => {
  const { http } = fakeHttp(new Map([["POST https://mcp.example.com/mcp", { status: 200 }]]));
  const found = await discoverMcpAuthorization({ serverUrl: "https://mcp.example.com/mcp", http });
  assert.deepEqual(found, ok({ kind: "open" }));
});

test("follows a 401 to the resource metadata and then the authorization server", async () => {
  const { http } = fakeHttp(
    new Map<string, Route>([
      [
        "POST https://mcp.example.com/mcp",
        {
          status: 401,
          headers: new Headers({
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"',
          }),
        },
      ],
      [
        "GET https://mcp.example.com/.well-known/oauth-protected-resource/mcp",
        {
          status: 200,
          body: JSON.stringify({
            resource: "https://mcp.example.com/mcp",
            authorization_servers: ["https://auth.example.com"],
            scopes_supported: ["crm.read", "crm.write"],
          }),
        },
      ],
      [
        "GET https://auth.example.com/.well-known/oauth-authorization-server",
        { status: 200, body: AS_METADATA },
      ],
    ]),
  );
  const found = await discoverMcpAuthorization({ serverUrl: "https://mcp.example.com/mcp", http });
  assert.ok(found.ok && found.value.kind === "oauth");
  assert.deepEqual(found.value.authorization, {
    resource: "https://mcp.example.com/mcp",
    authorizationEndpoint: "https://auth.example.com/authorize",
    tokenEndpoint: "https://auth.example.com/token",
    registrationEndpoint: "https://auth.example.com/register",
    scope: "crm.read crm.write",
    supportsClientIdMetadata: true,
    tokenEndpointAuthMethods: ["client_secret_post", "none"],
  });
});

test("with no resource metadata, the server's origin is its own authorization server", async () => {
  const { http, requests } = fakeHttp(
    new Map<string, Route>([
      ["POST https://mcp.example.com/mcp", { status: 401 }],
      [
        "GET https://mcp.example.com/.well-known/openid-configuration",
        {
          status: 200,
          body: JSON.stringify({
            authorization_endpoint: "https://mcp.example.com/authorize",
            token_endpoint: "https://mcp.example.com/token",
          }),
        },
      ],
    ]),
  );
  const found = await discoverMcpAuthorization({ serverUrl: "https://mcp.example.com/mcp", http });
  assert.ok(found.ok && found.value.kind === "oauth");
  assert.equal(found.value.authorization.tokenEndpoint, "https://mcp.example.com/token");
  assert.equal(found.value.authorization.registrationEndpoint, null);
  // The path-specific resource metadata is tried before the root one.
  assert.deepEqual(
    requests
      .filter((request) => request.method === "GET")
      .map((request) => request.url)
      .slice(0, 2),
    [
      "https://mcp.example.com/.well-known/oauth-protected-resource/mcp",
      "https://mcp.example.com/.well-known/oauth-protected-resource",
    ],
  );
});

test("refuses an authorization server whose endpoints are not HTTPS", async () => {
  const { http } = fakeHttp(
    new Map<string, Route>([
      ["POST https://mcp.example.com/mcp", { status: 401 }],
      [
        "GET https://mcp.example.com/.well-known/oauth-authorization-server",
        {
          status: 200,
          body: JSON.stringify({
            authorization_endpoint: "http://evil.example.com/authorize",
            token_endpoint: "http://evil.example.com/token",
          }),
        },
      ],
    ]),
  );
  const found = await discoverMcpAuthorization({ serverUrl: "https://mcp.example.com/mcp", http });
  assert.equal(found.ok, false);
});

test("registers as a public client with the redirect URL", async () => {
  const { http, requests } = fakeHttp(
    new Map([
      [
        "POST https://auth.example.com/register",
        { status: 201, body: JSON.stringify({ client_id: "client-123" }) },
      ],
    ]),
  );
  const client = await registerClient({
    authorization,
    redirectUri: "https://vox.example.com/api/mcp/oauth/callback",
    clientName: "Bulbula",
    clientUri: "https://vox.example.com",
    http,
  });
  assert.deepEqual(client, ok({ clientId: "client-123", clientSecret: null, authMethod: "none" }));
  const sent = JSON.parse(requests[0]?.body ?? "{}");
  assert.deepEqual(sent.redirect_uris, ["https://vox.example.com/api/mcp/oauth/callback"]);
  assert.equal(sent.scope, "crm.read");
});

test("the authorization URL carries PKCE, the state and the resource", () => {
  const pkce = pkcePair();
  const url = new URL(
    authorizationUrl({
      authorization,
      clientId: "client-123",
      redirectUri: "https://vox.example.com/cb",
      state: "state-1",
      codeChallenge: pkce.challenge,
    }),
  );
  assert.equal(url.origin + url.pathname, "https://auth.example.com/authorize");
  assert.equal(url.searchParams.get("code_challenge"), pkce.challenge);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("state"), "state-1");
  assert.equal(url.searchParams.get("resource"), "https://mcp.example.com/mcp");
  assert.equal(url.searchParams.get("scope"), "crm.read");
  assert.notEqual(pkce.verifier, pkce.challenge);
});

test("exchanges a code with the secret in the body, and computes the expiry", async () => {
  const { http, requests } = fakeHttp(
    new Map([
      [
        "POST https://auth.example.com/token",
        {
          status: 200,
          body: JSON.stringify({
            access_token: "at-1",
            token_type: "Bearer",
            expires_in: 1800,
            refresh_token: "rt-1",
          }),
        },
      ],
    ]),
  );
  const now = new Date("2026-10-25T12:00:00Z");
  const tokens = await exchangeCode({
    tokenEndpoint: "https://auth.example.com/token",
    client: { clientId: "id", clientSecret: "shh", authMethod: "client_secret_post" },
    code: "code-1",
    codeVerifier: "verifier-1",
    redirectUri: "https://vox.example.com/cb",
    resource: "https://mcp.example.com/mcp",
    http,
    now,
  });
  assert.deepEqual(
    tokens,
    ok({
      accessToken: "at-1",
      refreshToken: "rt-1",
      expiresAt: new Date("2026-10-25T12:30:00Z"),
    }),
  );
  const form = new URLSearchParams(requests[0]?.body);
  assert.equal(form.get("grant_type"), "authorization_code");
  assert.equal(form.get("code_verifier"), "verifier-1");
  assert.equal(form.get("client_secret"), "shh");
  assert.equal(form.get("resource"), "https://mcp.example.com/mcp");
  assert.equal(requests[0]?.headers["authorization"], undefined);
});

test("a Basic client sends its secret in the header, not the body", async () => {
  const { http, requests } = fakeHttp(
    new Map([
      [
        "POST https://auth.example.com/token",
        { status: 200, body: JSON.stringify({ access_token: "at-2" }) },
      ],
    ]),
  );
  await refreshTokens({
    tokenEndpoint: "https://auth.example.com/token",
    client: { clientId: "id", clientSecret: "shh", authMethod: "client_secret_basic" },
    refreshToken: "rt-1",
    resource: "https://mcp.example.com/mcp",
    http,
  });
  assert.equal(
    requests[0]?.headers["authorization"],
    `Basic ${Buffer.from("id:shh").toString("base64")}`,
  );
  assert.equal(new URLSearchParams(requests[0]?.body).get("client_secret"), null);
});

test("a refresh without a new refresh token keeps the old one", async () => {
  const { http } = fakeHttp(
    new Map([
      [
        "POST https://auth.example.com/token",
        { status: 200, body: JSON.stringify({ access_token: "at-2" }) },
      ],
    ]),
  );
  const tokens = await refreshTokens({
    tokenEndpoint: "https://auth.example.com/token",
    client: { clientId: "id", clientSecret: null, authMethod: "none" },
    refreshToken: "rt-1",
    resource: "https://mcp.example.com/mcp",
    http,
  });
  assert.ok(tokens.ok);
  assert.equal(tokens.value.refreshToken, "rt-1");
  assert.equal(tokens.value.expiresAt, null);
});

test("a revoked grant is a credential error, so the person is asked to sign in again", async () => {
  const { http } = fakeHttp(
    new Map([
      [
        "POST https://auth.example.com/token",
        {
          status: 400,
          body: JSON.stringify({ error: "invalid_grant", error_description: "Token revoked" }),
        },
      ],
    ]),
  );
  const refresh = oauthRefresher(http);
  const renewed = await refresh({
    client: { clientId: "id", clientSecret: null, authMethod: "none" },
    tokenEndpoint: "https://auth.example.com/token",
    resource: "https://mcp.example.com/mcp",
    tokens: { accessToken: "at-1", refreshToken: "rt-1", expiresAt: null },
  });
  assert.equal(renewed.ok, false);
  assert.equal(renewed.ok ? undefined : renewed.error.code, "credential_missing");

  const withoutRefresh = await refresh({
    client: { clientId: "id", clientSecret: null, authMethod: "none" },
    tokenEndpoint: "https://auth.example.com/token",
    resource: "https://mcp.example.com/mcp",
    tokens: { accessToken: "at-1", refreshToken: null, expiresAt: null },
  });
  assert.equal(withoutRefresh.ok ? undefined : withoutRefresh.error.code, "credential_missing");
});
