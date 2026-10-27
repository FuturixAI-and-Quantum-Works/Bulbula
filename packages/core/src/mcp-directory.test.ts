import assert from "node:assert/strict";
import { test } from "node:test";
import { mcpServerAuthSchema, mcpServerUrlSchema } from "./mcp";
import {
  directoryKeyValue,
  directoryServerUrl,
  mcpDirectory,
  mcpDirectoryCategories,
  type McpDirectoryEntry,
} from "./mcp-directory";

const entries: readonly McpDirectoryEntry[] = mcpDirectory;

function entry(id: string): McpDirectoryEntry {
  const found = entries.find((candidate) => candidate.id === id);
  assert.ok(found, id);
  return found;
}

test("every directory entry has a unique id and a listed category", () => {
  assert.equal(new Set(entries.map((candidate) => candidate.id)).size, entries.length);
  const categories = new Set<string>(mcpDirectoryCategories.map((category) => category.id));
  for (const candidate of entries) assert.ok(categories.has(candidate.category), candidate.id);
});

test("every entry has either a URL or a pasted one, and a URL with {account} says what goes there", () => {
  for (const candidate of entries) {
    assert.notEqual(candidate.url === undefined, candidate.pastedUrl === undefined, candidate.id);
    if (candidate.url === undefined) continue;
    const hasAccount = candidate.url.includes("{account}");
    assert.equal(hasAccount, candidate.account !== undefined, candidate.id);
    const url = directoryServerUrl(candidate, "acme");
    assert.ok(url !== null && mcpServerUrlSchema.safeParse(url).success, candidate.id);
  }
});

test("every server that needs an app, a key or a pasted URL says where to make it", () => {
  for (const candidate of entries) {
    const needsSetup =
      candidate.signIn === "oauth_app" ||
      candidate.signIn === "api_key" ||
      candidate.pastedUrl !== undefined;
    if (needsSetup) assert.ok(candidate.setup !== undefined, candidate.id);
  }
});

test("a server takes a key exactly when it signs in with one, in a header the form accepts", () => {
  for (const candidate of entries) {
    assert.equal(candidate.signIn === "api_key", candidate.key !== undefined, candidate.id);
    if (candidate.key === undefined) continue;
    const value = directoryKeyValue(candidate.key, "secret");
    assert.ok(
      mcpServerAuthSchema.safeParse({ headerName: candidate.key.header, value }).success,
      candidate.id,
    );
  }
});

test("an account is read from a bare subdomain, a host name or a full URL", () => {
  const shopify = entry("shopify");
  const expected = "https://acme-store.myshopify.com/api/ucp/mcp";
  assert.equal(directoryServerUrl(shopify, "acme-store"), expected);
  assert.equal(directoryServerUrl(shopify, " Acme-Store.myshopify.com "), expected);
  assert.equal(directoryServerUrl(shopify, "https://acme-store.myshopify.com/admin"), expected);
});

test("an account that is not a subdomain gives no URL", () => {
  const shopify = entry("shopify");
  assert.equal(directoryServerUrl(shopify, ""), null);
  assert.equal(directoryServerUrl(shopify, "-acme"), null);
  assert.equal(directoryServerUrl(shopify, "acme store"), null);
});

test("a pasted URL is used as given, and a fixed one ignores what was typed", () => {
  assert.equal(
    directoryServerUrl(entry("zoho"), " https://acme-1.zohomcp.com/mcp/message?key=k "),
    "https://acme-1.zohomcp.com/mcp/message?key=k",
  );
  assert.equal(directoryServerUrl(entry("zoho"), "  "), null);
  assert.equal(directoryServerUrl(entry("notion"), "anything"), "https://mcp.notion.com/mcp");
});

test("a bearer key gets its prefix once, and a raw key is sent as pasted", () => {
  const bearer = { label: "Token", header: "Authorization", scheme: "bearer" } as const;
  assert.equal(directoryKeyValue(bearer, " abc "), "Bearer abc");
  assert.equal(directoryKeyValue(bearer, "bearer abc"), "bearer abc");
  const raw = { label: "Key", header: "X-Goog-Api-Key", scheme: "raw" } as const;
  assert.equal(directoryKeyValue(raw, " abc "), "abc");
});
