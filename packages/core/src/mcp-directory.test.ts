import assert from "node:assert/strict";
import { test } from "node:test";
import { mcpServerUrlSchema } from "./mcp";
import { mcpDirectory } from "./mcp-directory";

test("every directory entry is a valid server URL with a unique id", () => {
  for (const entry of mcpDirectory) {
    assert.ok(mcpServerUrlSchema.safeParse(entry.url).success, entry.id);
  }
  assert.equal(new Set(mcpDirectory.map((entry) => entry.id)).size, mcpDirectory.length);
});

test("every server that needs an app says where to create it", () => {
  for (const entry of mcpDirectory) {
    if (entry.signIn === "oauth_app") assert.ok("setup" in entry, entry.id);
  }
});
