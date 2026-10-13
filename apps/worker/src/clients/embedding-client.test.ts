import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { appError, err, ok, type EmbeddingConfig } from "@voxai/core";
import { createEmbeddingClient } from "./embedding-client";

/**
 * Tests for the embedding client against a fake OpenAI-compatible server.
 *
 * `fetch` is replaced for each test, so nothing here reaches a real provider, and the
 * credential lookup is injected, so nothing reaches the database. What is asserted is
 * the request the client builds (where it goes, what it sends, which key) and the
 * responses it refuses, since a refused response is the only thing standing between
 * a misconfigured model and vectors that silently cannot be compared.
 */

type RecordedRequest = {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: { readonly model: string; readonly input: readonly string[] };
};

const realFetch = globalThis.fetch;
let requests: RecordedRequest[] = [];

/** Serves every request with vectors of the given width, one per input. */
function serveVectors(width: number): void {
  globalThis.fetch = async (input, init) => {
    const body: unknown = JSON.parse(String(init?.body));
    // SAFETY: the client under test always sends `{ model, input }`; the assertions
    // below would fail on any other shape.
    const request = body as RecordedRequest["body"];
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    requests.push({ url: String(input), headers, body: request });

    return Response.json({
      data: request.input.map((_, index) => ({
        index,
        embedding: Array.from({ length: width }, () => 0.01),
      })),
      usage: { prompt_tokens: 3, total_tokens: 3 },
    });
  };
}

const ollama: EmbeddingConfig = {
  baseUrl: "http://localhost:11434/v1/",
  model: "nomic-embed-text",
  dimensions: 768,
  credentialProvider: null,
};

const openai: EmbeddingConfig = {
  baseUrl: "https://api.openai.com/v1",
  model: "text-embedding-3-small",
  dimensions: 1536,
  credentialProvider: "openai",
};

beforeEach(() => {
  requests = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("createEmbeddingClient", () => {
  it("posts to the configured base URL with the configured model", async () => {
    serveVectors(768);
    const client = createEmbeddingClient({ workspaceId: "w1", config: ollama });

    const result = await client.embed(["hello", "world"]);

    assert.ok(result.ok);
    assert.equal(result.value.vectors.length, 2);
    assert.equal(result.value.vectors[0]?.length, 768);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.url, "http://localhost:11434/v1/embeddings");
    assert.equal(requests[0]?.body.model, "nomic-embed-text");
    assert.deepEqual(requests[0]?.body.input, ["hello", "world"]);
  });

  it("sends no Authorization header when no credential is configured", async () => {
    serveVectors(768);
    let lookups = 0;
    const client = createEmbeddingClient({
      workspaceId: "w1",
      config: ollama,
      credentialFor: async () => {
        lookups += 1;
        return ok({ apiKey: "should-not-be-read" });
      },
    });

    const result = await client.embed(["hello"]);

    assert.ok(result.ok);
    assert.equal(lookups, 0);
    assert.equal(requests[0]?.headers.authorization, undefined);
  });

  it("reads the named credential for the workspace and sends it as a bearer token", async () => {
    serveVectors(1536);
    const seen: { workspaceId: string; provider: string }[] = [];
    const client = createEmbeddingClient({
      workspaceId: "w1",
      config: { ...openai, credentialProvider: "custom" },
      credentialFor: async (params) => {
        seen.push({ ...params });
        return ok({ apiKey: "sk-test" });
      },
    });

    const result = await client.embed(["hello"]);

    assert.ok(result.ok);
    assert.deepEqual(seen, [{ workspaceId: "w1", provider: "custom" }]);
    assert.equal(requests[0]?.headers.authorization, "Bearer sk-test");
  });

  it("fails without a request when the named credential is missing", async () => {
    serveVectors(1536);
    const client = createEmbeddingClient({
      workspaceId: "w1",
      config: openai,
      credentialFor: async () =>
        err(appError("credential_missing", "No openai credentials.", { retryable: false })),
    });

    const result = await client.embed(["hello"]);

    assert.equal(result.ok, false);
    assert.ok(!result.ok && result.error.code === "credential_missing");
    assert.equal(requests.length, 0);
  });

  it("rejects vectors whose width differs from the configured dimensions", async () => {
    // The server's model is 1024 wide, the base says 768: a swapped or misnamed model.
    serveVectors(1024);
    const client = createEmbeddingClient({ workspaceId: "w1", config: ollama });

    const result = await client.embed(["hello"]);

    assert.equal(result.ok, false);
    assert.ok(!result.ok && result.error.message.includes("1024"));
    assert.ok(!result.ok && result.error.message.includes("768"));
    assert.ok(!result.ok && !result.error.retryable);
  });

  it("names the endpoint by host in errors, never by full URL", async () => {
    globalThis.fetch = async () => new Response("upstream down", { status: 503 });
    const client = createEmbeddingClient({
      workspaceId: "w1",
      config: { ...ollama, baseUrl: "https://embed.example.com/v1?token=secret" },
    });

    const result = await client.embed(["hello"]);

    assert.equal(result.ok, false);
    assert.ok(!result.ok && result.error.message.startsWith("embed.example.com"));
    assert.ok(!result.ok && !result.error.message.includes("secret"));
  });

  it("batches long inputs and keeps them in order", async () => {
    serveVectors(768);
    const client = createEmbeddingClient({ workspaceId: "w1", config: ollama });
    const texts = Array.from({ length: 250 }, (_, index) => `chunk ${index}`);

    const result = await client.embed(texts);

    assert.ok(result.ok);
    assert.equal(result.value.vectors.length, 250);
    assert.deepEqual(
      requests.map((request) => request.body.input.length),
      [100, 100, 50],
    );
    assert.equal(result.value.totalTokens, 9);
  });
});
