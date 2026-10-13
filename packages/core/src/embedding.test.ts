import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EMBEDDING_STORAGE_DIMENSIONS,
  embeddingConfigSchema,
  embeddingsEndpoint,
  planEmbeddingChange,
  requiresReembedding,
  toStorageVector,
  type EmbeddingConfig,
} from "./embedding";

/**
 * Tests for the knowledge base embedding contract.
 *
 * The two properties that matter: a vector of the wrong width never reaches the
 * column, and a change that invalidates stored vectors never happens without the user
 * saying so. Either failure produces no error at all, only retrieval that quietly
 * returns the wrong passages.
 */

const openai: EmbeddingConfig = {
  baseUrl: "https://api.openai.com/v1",
  model: "text-embedding-3-small",
  dimensions: 1536,
  credentialProvider: "openai",
};

const ollama: EmbeddingConfig = {
  baseUrl: "http://localhost:11434/v1",
  model: "nomic-embed-text",
  dimensions: 768,
  credentialProvider: null,
};

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

describe("embeddingConfigSchema", () => {
  it("accepts a local endpoint with no credential", () => {
    assert.ok(embeddingConfigSchema.safeParse(ollama).success);
  });

  it("rejects a model wider than the storage column", () => {
    const result = embeddingConfigSchema.safeParse({ ...openai, dimensions: 3072 });
    assert.equal(result.success, false);
  });

  it("rejects a non-http base URL", () => {
    const result = embeddingConfigSchema.safeParse({ ...openai, baseUrl: "file:///etc/passwd" });
    assert.equal(result.success, false);
  });

  it("rejects zero and fractional dimensions", () => {
    assert.equal(embeddingConfigSchema.safeParse({ ...openai, dimensions: 0 }).success, false);
    assert.equal(embeddingConfigSchema.safeParse({ ...openai, dimensions: 76.8 }).success, false);
  });
});

describe("embeddingsEndpoint", () => {
  it("appends /embeddings to the base URL, with or without a trailing slash", () => {
    assert.equal(
      embeddingsEndpoint("http://localhost:11434/v1"),
      "http://localhost:11434/v1/embeddings",
    );
    assert.equal(
      embeddingsEndpoint("http://localhost:11434/v1/"),
      "http://localhost:11434/v1/embeddings",
    );
  });
});

describe("toStorageVector", () => {
  it("pads a narrower vector with zeros to the column width", () => {
    const result = toStorageVector([0.5, -0.25, 1], 3);
    assert.ok(result.ok);
    assert.equal(result.value.length, EMBEDDING_STORAGE_DIMENSIONS);
    assert.deepEqual(result.value.slice(0, 3), [0.5, -0.25, 1]);
    assert.ok(result.value.slice(3).every((value) => value === 0));
  });

  it("leaves cosine similarity unchanged by the padding", () => {
    const a = Array.from({ length: 768 }, (_, index) => Math.sin(index + 1));
    const b = Array.from({ length: 768 }, (_, index) => Math.cos(index * 0.5));
    const paddedA = toStorageVector(a, 768);
    const paddedB = toStorageVector(b, 768);
    assert.ok(paddedA.ok && paddedB.ok);
    assert.ok(Math.abs(cosine(a, b) - cosine(paddedA.value, paddedB.value)) < 1e-12);
  });

  it("rejects a vector whose width differs from the configured width", () => {
    const result = toStorageVector(
      Array.from({ length: 1024 }, () => 0.1),
      768,
    );
    assert.equal(result.ok, false);
    assert.ok(!result.ok && result.error.message.includes("1024"));
  });

  it("rejects a vector wider than the column", () => {
    const result = toStorageVector(
      Array.from({ length: 3072 }, () => 0.1),
      3072,
    );
    assert.equal(result.ok, false);
  });

  it("rejects non-finite values", () => {
    assert.equal(toStorageVector([0.1, Number.NaN], 2).ok, false);
  });
});

describe("requiresReembedding", () => {
  it("is false when only the credential changes", () => {
    const otherKey: EmbeddingConfig = { ...openai, credentialProvider: "custom" };
    assert.equal(requiresReembedding(openai, otherKey), false);
  });

  it("ignores a trailing slash on the base URL", () => {
    assert.equal(requiresReembedding(openai, { ...openai, baseUrl: `${openai.baseUrl}/` }), false);
  });

  it("is true for a different model, width, or endpoint", () => {
    assert.equal(requiresReembedding(openai, { ...openai, model: "text-embedding-3-large" }), true);
    assert.equal(requiresReembedding(openai, { ...openai, dimensions: 512 }), true);
    assert.equal(
      requiresReembedding(openai, { ...openai, baseUrl: "https://proxy.example.com/v1" }),
      true,
    );
  });
});

describe("planEmbeddingChange", () => {
  it("does nothing when nothing changed", () => {
    const plan = planEmbeddingChange({
      current: openai,
      next: openai,
      chunkCount: 40,
      confirmReembed: false,
    });
    assert.deepEqual(plan, { kind: "unchanged" });
  });

  it("updates in place when only the credential changes", () => {
    const plan = planEmbeddingChange({
      current: openai,
      next: { ...openai, credentialProvider: "custom" },
      chunkCount: 40,
      confirmReembed: false,
    });
    assert.deepEqual(plan, { kind: "update" });
  });

  it("refuses to drop indexed chunks without confirmation", () => {
    const plan = planEmbeddingChange({
      current: openai,
      next: ollama,
      chunkCount: 40,
      confirmReembed: false,
    });
    assert.deepEqual(plan, { kind: "confirmation_required", chunkCount: 40 });
  });

  it("re-embeds once confirmed", () => {
    const plan = planEmbeddingChange({
      current: openai,
      next: ollama,
      chunkCount: 40,
      confirmReembed: true,
    });
    assert.deepEqual(plan, { kind: "reembed" });
  });

  it("re-embeds without asking when nothing is indexed yet", () => {
    const plan = planEmbeddingChange({
      current: openai,
      next: ollama,
      chunkCount: 0,
      confirmReembed: false,
    });
    assert.deepEqual(plan, { kind: "reembed" });
  });
});
