import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appError, err, ok } from "@voxai/core";
import type { SynthesisEvent, SynthesizerAdapter } from "@voxai/providers";
import { speakVoiceSample, wavFromChunks, type VoiceSampleDependencies } from "./voice-sample";

const request = { provider: "sarvam", model: "bulbul:v2", voiceId: "anushka", text: "नमस्ते" };

function adapterSpeaking(
  events: readonly SynthesisEvent[],
  spoken: string[] = [],
): SynthesizerAdapter {
  return {
    providerId: "fake",
    listVoices: async () => ok([]),
    open: async () =>
      ok({
        speak: async (text: string) => {
          spoken.push(text);
        },
        flush: async () => {},
        cancel: async () => {},
        close: async () => {},
        events: (async function* () {
          yield* events;
        })(),
      }),
  };
}

function dependencies(overrides: Partial<VoiceSampleDependencies> = {}): VoiceSampleDependencies {
  return {
    loadCredentials: async () => ok({ apiKey: "secret" }),
    adapterFor: () => adapterSpeaking([]),
    ...overrides,
  };
}

function audio(bytes: readonly number[]): SynthesisEvent {
  return {
    type: "audio",
    chunk: { data: new Uint8Array(bytes), encoding: "linear16", sampleRate: 24000, timestampMs: 0 },
  };
}

describe("speakVoiceSample", () => {
  it("returns the spoken line as a playable WAV", async () => {
    const spoken: string[] = [];
    const events = [audio([1, 0]), audio([2, 0]), { type: "done", characterCount: 6 } as const];
    const result = await speakVoiceSample(
      request,
      dependencies({ adapterFor: () => adapterSpeaking(events, spoken) }),
    );

    assert.deepEqual(spoken, ["नमस्ते"]);
    assert.equal(result.status, "ok");
    const wav = Buffer.from(
      result.status === "ok" ? result.audio.replace("data:audio/wav;base64,", "") : "",
      "base64",
    );
    assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(wav.readUInt32LE(40), 4);
  });

  it("asks for a connection when the workspace has no key for the provider", async () => {
    const result = await speakVoiceSample(
      request,
      dependencies({
        loadCredentials: async () =>
          err(appError("credential_missing", "Connect Sarvam first.", { retryable: false })),
      }),
    );
    assert.deepEqual(result, { status: "not_connected" });
  });

  it("passes on what the provider said when synthesis fails", async () => {
    const failure = appError("provider_error", "Quota exceeded.", { retryable: false });
    const result = await speakVoiceSample(
      request,
      dependencies({ adapterFor: () => adapterSpeaking([{ type: "error", error: failure }]) }),
    );
    assert.deepEqual(result, { status: "error", message: "Quota exceeded." });
  });

  it("says when a provider has no voices to speak with", async () => {
    const result = await speakVoiceSample(request, dependencies({ adapterFor: () => undefined }));
    assert.deepEqual(result, { status: "unsupported" });
  });

  it("refuses an empty line before calling the provider", async () => {
    const result = await speakVoiceSample({ ...request, text: "  " }, dependencies());
    assert.equal(result.status, "error");
  });
});

describe("wavFromChunks", () => {
  it("decodes mu-law into 16-bit samples", () => {
    const wav = wavFromChunks([
      { data: new Uint8Array([0xff, 0x00]), encoding: "mulaw", sampleRate: 8000, timestampMs: 0 },
    ]);
    assert.equal(wav.readUInt32LE(24), 8000);
    assert.equal(wav.readInt16LE(44), 0);
    assert.ok(wav.readInt16LE(46) < -30000);
  });
});
