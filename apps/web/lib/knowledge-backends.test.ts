import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findProvider, knowledgeBackendSchema } from "@voxai/core";
import {
  canAuthenticateEmbeddings,
  knowledgeBackendInput,
  knowledgeBackendName,
  knowledgeBackendOptions,
} from "./knowledge-backends";

describe("knowledgeBackendOptions", () => {
  it("offers the built-in store always and a hosted one only once connected", () => {
    const options = knowledgeBackendOptions(new Set(["mem0"]));

    assert.deepEqual(options[0], { id: "builtin", name: "VoxAI (built in)", isAvailable: true });
    assert.deepEqual(
      options.map((option) => [option.id, option.isAvailable]),
      [
        ["builtin", true],
        ["cloudflare-ai-search", false],
        ["supermemory", false],
        ["mem0", true],
      ],
    );
  });
});

describe("knowledgeBackendInput", () => {
  it("sends a hosted store with no settings as its provider alone", () => {
    for (const id of ["builtin", "supermemory", "mem0"] as const) {
      const input = knowledgeBackendInput({ id, instance: "left-over", namespace: "left-over" });
      assert.deepEqual(input, { provider: id });
      assert.equal(knowledgeBackendSchema.safeParse(input).success, true);
    }
  });

  it("leaves a blank namespace out so the schema's default applies", () => {
    const input = knowledgeBackendInput({
      id: "cloudflare-ai-search",
      instance: "help",
      namespace: "  ",
    });
    assert.deepEqual(input, { provider: "cloudflare-ai-search", instance: "help" });
    assert.deepEqual(knowledgeBackendSchema.parse(input), {
      provider: "cloudflare-ai-search",
      namespace: "default",
      instance: "help",
    });
  });

  it("keeps a namespace the user typed", () => {
    const input = knowledgeBackendInput({
      id: "cloudflare-ai-search",
      instance: "help",
      namespace: " support ",
    });
    assert.deepEqual(knowledgeBackendSchema.parse(input), {
      provider: "cloudflare-ai-search",
      namespace: "support",
      instance: "help",
    });
  });
});

describe("knowledgeBackendName", () => {
  it("names the store from the catalogue", () => {
    assert.equal(
      knowledgeBackendName({
        provider: "cloudflare-ai-search",
        namespace: "default",
        instance: "help",
      }),
      "Cloudflare AI Search",
    );
    assert.equal(knowledgeBackendName({ provider: "builtin" }), "VoxAI (built in)");
  });
});

describe("canAuthenticateEmbeddings", () => {
  it("accepts a model provider's key and refuses a knowledge store's", () => {
    const openai = findProvider("llm", "openai");
    const supermemory = findProvider("knowledge", "supermemory");
    assert.ok(openai && supermemory);

    assert.equal(canAuthenticateEmbeddings(openai), true);
    assert.equal(canAuthenticateEmbeddings(supermemory), false);
  });
});
