import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findProvider, knowledgeBackendSchema } from "@voxai/core";
import {
  canAuthenticateEmbeddings,
  cloudflareSettingErrors,
  isBackendConnected,
  knowledgeBackendInput,
  knowledgeBackendName,
  knowledgeBackendOptions,
} from "./knowledge-backends";

describe("knowledgeBackendOptions", () => {
  it("offers the built-in store always and a hosted one only once connected", () => {
    const options = knowledgeBackendOptions(new Set(["mem0"]));

    assert.deepEqual(options[0], { id: "builtin", name: "Bulbula (built in)", isAvailable: true });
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

describe("cloudflareSettingErrors", () => {
  it("accepts names the schema accepts, and a blank namespace", () => {
    assert.deepEqual(cloudflareSettingErrors({ instance: "help_desk-2", namespace: "" }), {
      instance: null,
      namespace: null,
    });
  });

  it("leaves a blank instance to the incomplete check rather than flagging it", () => {
    assert.equal(cloudflareSettingErrors({ instance: "  ", namespace: "" }).instance, null);
  });

  it("refuses what the schema refuses, with the schema's message", () => {
    const errors = cloudflareSettingErrors({ instance: "Help Desk", namespace: "a/b" });
    assert.equal(errors.instance, "Use lowercase letters, digits, hyphens and underscores.");
    assert.equal(errors.namespace, "Use lowercase letters, digits, hyphens and underscores.");
    assert.equal(
      cloudflareSettingErrors({ instance: "a".repeat(65), namespace: "" }).instance,
      "Use 64 characters or fewer.",
    );
  });

  it("agrees with the schema on every case above", () => {
    for (const instance of ["help_desk-2", "Help Desk", "a".repeat(65)]) {
      const isValid = cloudflareSettingErrors({ instance, namespace: "" }).instance === null;
      const accepted = knowledgeBackendSchema.safeParse({
        provider: "cloudflare-ai-search",
        instance,
      }).success;
      assert.equal(isValid, accepted, instance);
    }
  });
});

describe("isBackendConnected", () => {
  it("is always true for the built-in store and follows the credential for a hosted one", () => {
    assert.equal(isBackendConnected({ provider: "builtin" }, new Set()), true);
    assert.equal(isBackendConnected({ provider: "mem0" }, new Set()), false);
    assert.equal(isBackendConnected({ provider: "mem0" }, new Set(["mem0"])), true);
    assert.equal(
      isBackendConnected(
        { provider: "cloudflare-ai-search", namespace: "default", instance: "help" },
        new Set(["supermemory"]),
      ),
      false,
    );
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
    assert.equal(knowledgeBackendName({ provider: "builtin" }), "Bulbula (built in)");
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
