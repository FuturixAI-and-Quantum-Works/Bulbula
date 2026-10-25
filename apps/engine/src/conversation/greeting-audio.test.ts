import assert from "node:assert/strict";
import { test } from "node:test";
import { audioProfileFor, ok, synthesizerConfigSchema } from "@voxai/core";
import type { SynthesisEvent, SynthesizerAdapter } from "@voxai/providers";
import { clearPreparedGreetings, prepareGreeting, type GreetingRequest } from "./greeting-audio.js";

/**
 * Greetings synthesised ahead: made once and reused, shared as they arrive, and forgotten
 * when they fail so the next call tries again.
 */

const audio = audioProfileFor("twilio");

/** A synthesizer that answers each utterance with `chunks` frames, or an error. */
function fakeSynthesizer(params: { readonly chunks: number; readonly fails?: boolean }) {
  let opens = 0;
  const adapter: SynthesizerAdapter = {
    providerId: "sarvam",
    listVoices: async () => ok([]),
    open: async () => {
      opens += 1;
      const events: SynthesisEvent[] = [];
      return ok({
        speak: async () => {},
        flush: async () => {
          for (let index = 0; index < params.chunks; index += 1) {
            events.push({
              type: "audio",
              chunk: { data: new Uint8Array(160), ...audio, timestampMs: 0 },
            });
          }
          events.push(
            params.fails === true
              ? {
                  type: "error",
                  error: { code: "provider_error", message: "boom", retryable: true },
                }
              : { type: "done", characterCount: 5 },
          );
        },
        cancel: async () => {},
        events: (async function* () {
          yield* events;
        })(),
        close: async () => {},
      });
    },
  };
  return { adapter, opens: () => opens };
}

function request(adapter: SynthesizerAdapter, text = "Hello."): GreetingRequest {
  return {
    callId: "call-1",
    text,
    synthesizer: { adapter, credentials: {} },
    config: synthesizerConfigSchema.parse({
      provider: "sarvam",
      model: "bulbul:v2",
      voiceId: "anushka",
    }),
    language: "hi-IN",
    audio,
  };
}

async function collect(stream: AsyncIterable<unknown>): Promise<number> {
  let count = 0;
  for await (const chunk of stream) if (chunk !== undefined) count += 1;
  return count;
}

test("a greeting is synthesised once and reused by the next call", async () => {
  clearPreparedGreetings();
  const synthesizer = fakeSynthesizer({ chunks: 4 });
  const first = prepareGreeting(request(synthesizer.adapter));
  assert.ok(first !== null);
  assert.equal(await collect(first.stream()), 4);

  const second = prepareGreeting(request(synthesizer.adapter));
  assert.equal(second, first);
  assert.equal(await collect(first.stream()), 4);
  assert.equal(synthesizer.opens(), 1);

  // Different words are different audio.
  prepareGreeting(request(synthesizer.adapter, "Namaste."));
  assert.equal(synthesizer.opens(), 2);
});

test("a failed greeting is forgotten, so the next call synthesises it again", async () => {
  clearPreparedGreetings();
  const synthesizer = fakeSynthesizer({ chunks: 0, fails: true });
  const first = prepareGreeting(request(synthesizer.adapter));
  assert.ok(first !== null);
  await first.firstChunkOrEnd();
  assert.equal(first.isEmpty, true);
  assert.equal(first.failed, true);

  prepareGreeting(request(synthesizer.adapter));
  assert.equal(synthesizer.opens(), 2);
});

test("an empty greeting is not synthesised", () => {
  clearPreparedGreetings();
  const synthesizer = fakeSynthesizer({ chunks: 1 });
  assert.equal(prepareGreeting(request(synthesizer.adapter, "  ")), null);
  assert.equal(synthesizer.opens(), 0);
});
