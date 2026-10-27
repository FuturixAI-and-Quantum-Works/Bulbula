import assert from "node:assert/strict";
import { test } from "node:test";
import { ok, type Result, type TranscriberConfig } from "@voxai/core";
import { linear16ToMulaw } from "../audio";
import type {
  AzureRecognizer,
  AzureRecognizerEvent,
  AzureRecognizerOptions,
  AzureSpeechSdk,
} from "../azure-speech";
import type { TranscriptEvent } from "../types";
import { createAzureTranscriberAdapter, recognitionLanguage } from "./azure";
import { transcriberFor } from "./registry";

const config = {
  provider: "azure-speech",
  model: "azure-standard",
  language: "en-IN",
  languageHints: [],
  keywords: ["Bulbula"],
  endpointingMs: 300,
  vadThreshold: 0.5,
  vadPrefixPaddingMs: 300,
  noiseReduction: false,
} satisfies TranscriberConfig;

const credentials = { apiKey: "azure-key", region: "centralindia" };

type FakeRecognizer = {
  readonly options: AzureRecognizerOptions;
  readonly written: Uint8Array[];
  readonly calls: string[];
  readonly emit: (event: AzureRecognizerEvent) => void;
};

/** An SDK whose recognizer records what it is given and emits what the test says. */
function fakeSdk(startResult: Result<void> = ok(undefined)) {
  const recognizers: FakeRecognizer[] = [];
  const sdk: AzureSpeechSdk = {
    createRecognizer(options): AzureRecognizer {
      const fake: FakeRecognizer = { options, written: [], calls: [], emit: options.onEvent };
      recognizers.push(fake);
      return {
        start: async () => {
          fake.calls.push("start");
          return startResult;
        },
        write: (pcm) => fake.written.push(pcm),
        finish: async () => {
          fake.calls.push("finish");
          options.onEvent({
            type: "recognized",
            text: "last words",
            offsetTicks: 0,
            durationTicks: 0,
            language: undefined,
          });
          options.onEvent({ type: "stopped" });
        },
        close: () => fake.calls.push("close"),
      };
    },
    createSynthesizer() {
      throw new Error("not used by the transcriber");
    },
  };
  return { sdk, recognizers };
}

async function collect(events: AsyncIterable<TranscriptEvent>): Promise<TranscriptEvent[]> {
  const seen: TranscriptEvent[] = [];
  for await (const event of events) seen.push(event);
  return seen;
}

async function openSession(sdk: AzureSpeechSdk, signal = new AbortController().signal) {
  const session = await createAzureTranscriberAdapter(sdk).open({
    config,
    credentials,
    encoding: "mulaw",
    sampleRate: 8000,
    signal,
  });
  assert.ok(session.ok, "the session opens");
  return session.value;
}

test("azure-speech is registered as a transcriber", () => {
  assert.equal(transcriberFor("azure-speech")?.providerId, "azure-speech");
});

test("the recognizer is configured from the transcriber config", async () => {
  const { sdk, recognizers } = fakeSdk();
  await openSession(sdk);
  const options = recognizers[0]?.options;
  assert.ok(options);
  assert.deepEqual(options.credentials, credentials);
  assert.equal(options.sampleRate, 16_000);
  assert.deepEqual(options.language, { kind: "fixed", language: "en-IN" });
  assert.equal(options.segmentationSilenceMs, 300);
  assert.deepEqual(options.phrases, ["Bulbula"]);
});

test("the language is fixed, detected among the hints, or English by default", () => {
  assert.deepEqual(recognitionLanguage({ ...config, language: "hi-IN" }), {
    kind: "fixed",
    language: "hi-IN",
  });
  assert.deepEqual(
    recognitionLanguage({
      ...config,
      language: "hi-IN",
      languageHints: ["en-IN", "hi-IN", "ta-IN"],
    }),
    { kind: "detect", candidates: ["hi-IN", "en-IN", "ta-IN"] },
  );
  const { language: _omitted, ...withoutLanguage } = config;
  assert.deepEqual(recognitionLanguage(withoutLanguage), { kind: "fixed", language: "en-US" });
  assert.deepEqual(recognitionLanguage({ ...withoutLanguage, languageHints: ["ta-IN"] }), {
    kind: "fixed",
    language: "ta-IN",
  });
  const many = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"].map((code) => `${code}a-IN`);
  const detected = recognitionLanguage({ ...withoutLanguage, languageHints: many });
  assert.equal(detected.kind === "detect" ? detected.candidates.length : 0, 10);
});

test("bare language tags become Azure locales, and one with no locale is dropped", () => {
  assert.deepEqual(recognitionLanguage({ ...config, language: "hi" }), {
    kind: "fixed",
    language: "hi-IN",
  });
  assert.deepEqual(
    recognitionLanguage({ ...config, language: "hi", languageHints: ["hi-IN", "xx", "es"] }),
    { kind: "detect", candidates: ["hi-IN", "es-ES"] },
  );
  const { language: _omitted, ...withoutLanguage } = config;
  assert.deepEqual(recognitionLanguage({ ...withoutLanguage, languageHints: ["xx"] }), {
    kind: "fixed",
    language: "en-US",
  });
});

test("μ-law from the phone leg reaches Azure as 16 kHz linear16", async () => {
  const { sdk, recognizers } = fakeSdk();
  const session = await openSession(sdk);

  const samples = new Uint8Array(160 * 2);
  const view = new DataView(samples.buffer);
  for (let index = 0; index < 160; index += 1) view.setInt16(index * 2, 4000, true);
  await session.write({
    data: linear16ToMulaw(samples),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 0,
  });

  const written = recognizers[0]?.written[0];
  assert.ok(written);
  // 20ms of audio: 320 samples of two bytes at 16 kHz.
  assert.equal(written.length, 640);
  const decoded = new DataView(written.buffer, written.byteOffset, written.byteLength).getInt16(
    0,
    true,
  );
  assert.ok(Math.abs(decoded - 4000) < 200, `decoded ${decoded}, near the 4000 that was encoded`);
});

test("recognizer events become transcript events", async () => {
  const { sdk, recognizers } = fakeSdk();
  const session = await openSession(sdk);
  const recognizer = recognizers[0];
  assert.ok(recognizer);

  recognizer.emit({ type: "speech_start", offsetTicks: 5_000_000 });
  recognizer.emit({ type: "recognizing", text: "", offsetTicks: 0, durationTicks: 0 });
  recognizer.emit({
    type: "recognizing",
    text: "hello",
    offsetTicks: 5_000_000,
    durationTicks: 4_000_000,
  });
  recognizer.emit({
    type: "recognized",
    text: "Hello there.",
    offsetTicks: 5_000_000,
    durationTicks: 12_000_000,
    language: "en-IN",
  });
  recognizer.emit({
    type: "recognized",
    text: "Hmm.",
    offsetTicks: 0,
    durationTicks: 0,
    language: "Unknown",
  });
  recognizer.emit({
    type: "canceled",
    failure: "credentials",
    details: "WebSocket upgrade failed: 401",
  });
  recognizer.emit({ type: "stopped" });

  const seen = await collect(session.events);
  assert.deepEqual(seen.slice(0, 4), [
    { type: "speech_started", timestampMs: 500 },
    { type: "partial", text: "hello", timestampMs: 900 },
    {
      type: "final",
      text: "Hello there.",
      timestampMs: 1700,
      audioDurationMs: 1200,
      language: "en-IN",
    },
    { type: "final", text: "Hmm.", timestampMs: 0, audioDurationMs: 0 },
  ]);
  const failure = seen[4];
  assert.equal(failure?.type, "error");
  assert.equal(failure.type === "error" ? failure.error.code : undefined, "credential_missing");
  assert.equal(seen.length, 5, "the stream ends when the session stops");
});

test("finish flushes the last phrase and ends the stream", async () => {
  const { sdk, recognizers } = fakeSdk();
  const session = await openSession(sdk);
  await session.finish();
  const seen = await collect(session.events);
  assert.deepEqual(
    seen.map((event) => (event.type === "final" ? event.text : event.type)),
    ["last words"],
  );
  assert.deepEqual(recognizers[0]?.calls, ["start", "finish"]);
});

test("aborting the call closes the recognizer and ends the stream", async () => {
  const { sdk, recognizers } = fakeSdk();
  const controller = new AbortController();
  const session = await openSession(sdk, controller.signal);
  const pending = collect(session.events);
  controller.abort();
  assert.deepEqual(await pending, []);
  assert.deepEqual(recognizers[0]?.calls, ["start", "close"]);
});

test("a recognizer that fails to start is closed and the failure returned", async () => {
  const { sdk, recognizers } = fakeSdk({
    ok: false,
    error: { code: "provider_error", message: "no", retryable: true },
  });
  const session = await createAzureTranscriberAdapter(sdk).open({
    config,
    credentials,
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(session.ok, false);
  assert.deepEqual(recognizers[0]?.calls, ["start", "close"]);
});

test("a missing region or a hostname in it is refused before the SDK is touched", async () => {
  const { sdk, recognizers } = fakeSdk();
  const adapter = createAzureTranscriberAdapter(sdk);
  const sessions = await Promise.all(
    ["", "evil.example/"].map((region) =>
      adapter.open({
        config,
        credentials: { apiKey: "azure-key", region },
        encoding: "mulaw",
        sampleRate: 8000,
        signal: new AbortController().signal,
      }),
    ),
  );
  assert.deepEqual(
    sessions.map((session) => (session.ok ? undefined : session.error.code)),
    ["credential_missing", "credential_missing"],
  );
  assert.equal(recognizers.length, 0);
});
