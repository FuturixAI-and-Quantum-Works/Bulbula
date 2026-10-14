import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  knowledgeBackendColumns,
  knowledgeBackendIds,
  knowledgeScope,
  parseKnowledgeBackend,
  type KnowledgeBackend,
} from "./knowledge-backend";

const knowledgeBaseId = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";

describe("knowledgeScope", () => {
  it("prefixes the base id, so two bases never share a scope", () => {
    assert.equal(knowledgeScope(knowledgeBaseId), `voxai-kb-${knowledgeBaseId}`);
    assert.notEqual(
      knowledgeScope(knowledgeBaseId),
      knowledgeScope("11111111-2222-4333-8444-555555555555"),
    );
  });

  it("fits Supermemory's namespace rule", () => {
    const scope = knowledgeScope(knowledgeBaseId);
    assert.match(scope, /^[a-zA-Z0-9_:-]+$/);
    assert.ok(scope.length <= 100, `${scope.length} characters`);
  });
});

describe("parseKnowledgeBackend", () => {
  it("reads each variant back from the columns it was written to", () => {
    const backends: readonly KnowledgeBackend[] = [
      { provider: "builtin" },
      { provider: "cloudflare-ai-search", namespace: "default", instance: "help-centre" },
      { provider: "supermemory" },
      { provider: "mem0" },
    ];
    for (const backend of backends) {
      assert.deepEqual(parseKnowledgeBackend(knowledgeBackendColumns(backend)), {
        ok: true,
        value: backend,
      });
    }
  });

  it("covers every backend id", () => {
    assert.deepEqual(knowledgeBackendIds, [
      "builtin",
      "cloudflare-ai-search",
      "supermemory",
      "mem0",
    ]);
  });

  it("fills Cloudflare's default namespace when the settings omit it", () => {
    assert.deepEqual(
      parseKnowledgeBackend({
        backend: "cloudflare-ai-search",
        backendSettings: { instance: "docs" },
      }),
      {
        ok: true,
        value: { provider: "cloudflare-ai-search", namespace: "default", instance: "docs" },
      },
    );
  });

  it("refuses a Cloudflare backend with no instance, naming the field", () => {
    const result = parseKnowledgeBackend({
      backend: "cloudflare-ai-search",
      backendSettings: null,
    });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "invalid_state");
    assert.equal(result.error.retryable, false);
    assert.equal(result.error.details?.["fields"], "instance");
  });

  it("refuses an instance name that would change the request path", () => {
    const result = parseKnowledgeBackend({
      backend: "cloudflare-ai-search",
      backendSettings: { instance: "../other" },
    });
    assert.ok(!result.ok);
  });

  it("refuses a backend id the union does not know", () => {
    const result = parseKnowledgeBackend({ backend: "pinecone", backendSettings: null });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "invalid_state");
  });
});
