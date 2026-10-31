import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appError, err, ok } from "@voxai/core";
import type { SynthesizerAdapter, Voice } from "@voxai/providers";
import {
  describeVoice,
  loadVoices,
  matchesVoice,
  type VoiceCatalogDependencies,
} from "./voice-catalog";

/**
 * The voice list's outcomes, against a stand-in adapter.
 *
 * What matters is which of the four results each situation maps to, since each makes
 * the picker do something different.
 */

const voices: readonly Voice[] = [
  { id: "b", name: "Zara" },
  { id: "a", name: "Aria", gender: "female" },
];

function adapterReturning(
  result: Awaited<ReturnType<SynthesizerAdapter["listVoices"]>>,
): SynthesizerAdapter {
  return {
    providerId: "fake",
    open: async () => err(appError("internal", "not used", { retryable: false })),
    listVoices: async () => result,
  };
}

function dependencies(overrides: Partial<VoiceCatalogDependencies> = {}): VoiceCatalogDependencies {
  return {
    loadCredentials: async () => ok({ apiKey: "secret" }),
    adapterFor: () => adapterReturning(ok(voices)),
    ...overrides,
  };
}

describe("loadVoices", () => {
  it("returns the provider's voices sorted by name", async () => {
    const result = await loadVoices("elevenlabs", dependencies());

    assert.equal(result.status, "ok");
    assert.deepEqual(result.status === "ok" ? result.voices.map((voice) => voice.name) : [], [
      "Aria",
      "Zara",
    ]);
  });

  it("is unsupported when the provider has no adapter", async () => {
    const result = await loadVoices("nobody", dependencies({ adapterFor: () => undefined }));

    assert.deepEqual(result, { status: "unsupported" });
  });

  it("is not connected when the workspace has no credential", async () => {
    const result = await loadVoices(
      "elevenlabs",
      dependencies({
        loadCredentials: async () =>
          err(appError("credential_missing", "No credentials.", { retryable: false })),
      }),
    );

    assert.deepEqual(result, { status: "not_connected" });
  });

  it("reports a credential that cannot be decrypted as an error, not as not connected", async () => {
    const result = await loadVoices(
      "elevenlabs",
      dependencies({
        loadCredentials: async () =>
          err(appError("internal", "Could not decrypt.", { retryable: false })),
      }),
    );

    assert.deepEqual(result, { status: "error", message: "Could not decrypt." });
  });

  it("passes a provider failure through as an error", async () => {
    const result = await loadVoices(
      "elevenlabs",
      dependencies({
        adapterFor: () =>
          adapterReturning(
            err(appError("provider_error", "ElevenLabs said no.", { retryable: false })),
          ),
      }),
    );

    assert.deepEqual(result, { status: "error", message: "ElevenLabs said no." });
  });
});

describe("describeVoice and matchesVoice", () => {
  const ananya: Voice = {
    id: "ananya-v1",
    name: "Ananya",
    gender: "female",
    languages: ["Hindi", "English", "Tamil"],
  };

  it("names the gender and at most two languages, and nothing for a voice that says neither", () => {
    assert.equal(describeVoice(ananya), "Female · Hindi, English");
    assert.equal(describeVoice({ id: "x", name: "X" }), "");
  });

  it("matches a search on the name, id, gender or any language, ignoring case", () => {
    assert.ok(matchesVoice(ananya, "  ANANYA "));
    assert.ok(matchesVoice(ananya, "v1"));
    assert.ok(matchesVoice(ananya, "female"));
    assert.ok(matchesVoice(ananya, "tamil"));
    assert.ok(matchesVoice(ananya, ""));
    assert.ok(!matchesVoice(ananya, "kabir"));
  });
});
