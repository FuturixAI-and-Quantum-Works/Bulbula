import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AudioEncoding, JsonValue, SynthesizerConfig } from "@voxai/core";
import { linearToMulawSample } from "../audio";
import type {
  AzureSpeechSdk,
  AzureSynthesisOutcome,
  AzureSynthesizerOptions,
} from "../azure-speech";
import type { SynthesisEvent } from "../types";
import { azureOutputFormat, buildSsml, createAzureSynthesizerAdapter } from "./azure";
import { synthesizerFor } from "./registry";

const config = {
  provider: "azure-speech",
  model: "neural",
  voiceId: "hi-IN-SwaraNeural",
  stream: true,
  bufferSize: 220,
  speed: 1.25,
  caching: true,
} satisfies SynthesizerConfig;

const credentials = { apiKey: "azure-key", region: "centralindia" };

type FakeSynthesizer = {
  readonly options: AzureSynthesizerOptions;
  readonly ssml: string[];
  isClosed: boolean;
  /** Hands audio to whatever utterance was last started, even after a cancel. */
  deliver: (audio: Uint8Array) => void;
  settle: (outcome: AzureSynthesisOutcome) => void;
};

function fakeSdk() {
  const synthesizers: FakeSynthesizer[] = [];
  const sdk: AzureSpeechSdk = {
    createRecognizer() {
      throw new Error("not used by the synthesizer");
    },
    createSynthesizer(options) {
      const fake: FakeSynthesizer = {
        options,
        ssml: [],
        isClosed: false,
        deliver: () => {},
        settle: () => {},
      };
      synthesizers.push(fake);
      return {
        speak(ssml, onAudio) {
          fake.ssml.push(ssml);
          fake.deliver = onAudio;
          return new Promise((resolve) => {
            fake.settle = resolve;
          });
        },
        close() {
          fake.isClosed = true;
          fake.settle({ kind: "closed" });
        },
      };
    },
  };
  return { sdk, synthesizers };
}

async function openSession(
  sdk: AzureSpeechSdk,
  encoding: AudioEncoding = "mulaw",
  sampleRate = 8000,
  signal = new AbortController().signal,
) {
  const session = await createAzureSynthesizerAdapter(sdk).open({
    config,
    credentials,
    encoding,
    sampleRate,
    language: "hi-IN",
    signal,
  });
  assert.ok(session.ok, "the session opens");
  return session.value;
}

async function take(events: AsyncIterable<SynthesisEvent>, count: number) {
  const seen: SynthesisEvent[] = [];
  for await (const event of events) {
    seen.push(event);
    if (seen.length === count) break;
  }
  return seen;
}

/** Lets the adapter's awaited calls run up to the fake's pending promise. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("azure-speech is registered as a synthesizer", () => {
  assert.equal(synthesizerFor("azure-speech")?.providerId, "azure-speech");
});

test("SSML escapes the text and the voice, and carries the rate and language", () => {
  assert.equal(
    buildSsml({
      text: `Tom & "Jerry" <3 it's`,
      voiceId: "en-US-Ava'Neural",
      speed: 1.25,
      language: "en-IN",
    }),
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-IN">` +
      `<voice name="en-US-Ava&apos;Neural"><prosody rate="1.25">` +
      `Tom &amp; &quot;Jerry&quot; &lt;3 it&apos;s</prosody></voice></speak>`,
  );
});

test("SSML clamps the rate and falls back to the voice's locale, then en-US", () => {
  const slow = buildSsml({
    text: "a",
    voiceId: "ta-IN-PallaviNeural",
    speed: 0.1,
    language: undefined,
  });
  assert.match(slow, /xml:lang="ta-IN"/);
  assert.match(slow, /rate="0.5"/);
  const fast = buildSsml({ text: "a", voiceId: "custom", speed: 9, language: undefined });
  assert.match(fast, /xml:lang="en-US"/);
  assert.match(fast, /rate="2"/);
});

test("SSML gives a bare language its locale, and falls back to the voice's for one with none", () => {
  const bare = buildSsml({ text: "a", voiceId: "custom", speed: 1, language: "hi" });
  assert.match(bare, /xml:lang="hi-IN"/);
  const unknown = buildSsml({
    text: "a",
    voiceId: "ta-IN-PallaviNeural",
    speed: 1,
    language: "xx",
  });
  assert.match(unknown, /xml:lang="ta-IN"/);
});

test("the output format matches the leg, or falls back to 16 kHz PCM", () => {
  assert.equal(azureOutputFormat("mulaw", 8000).format, "Raw8Khz8BitMonoMULaw");
  assert.equal(azureOutputFormat("linear16", 8000).format, "Raw8Khz16BitMonoPcm");
  assert.equal(azureOutputFormat("linear16", 16_000).format, "Raw16Khz16BitMonoPcm");
  assert.equal(azureOutputFormat("linear16", 24_000).format, "Raw24Khz16BitMonoPcm");
  assert.deepEqual(azureOutputFormat("linear16", 44_100), {
    format: "Raw16Khz16BitMonoPcm",
    encoding: "linear16",
    sampleRate: 16_000,
  });
  assert.equal(azureOutputFormat("mulaw", 16_000).format, "Raw16Khz16BitMonoPcm");
});

test("one flush is one synthesis, its μ-law passed through and its characters counted", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk);
  await session.speak("Namaste, ");
  await session.speak("aap kaise hain?");
  const flushed = session.flush();
  await settle();

  const synthesizer = synthesizers[0];
  assert.ok(synthesizer);
  assert.equal(synthesizer.options.format, "Raw8Khz8BitMonoMULaw");
  assert.deepEqual(synthesizer.options.credentials, credentials);
  assert.equal(synthesizer.ssml.length, 1);
  assert.match(synthesizer.ssml[0] ?? "", /xml:lang="hi-IN".*Namaste, aap kaise hain\?/);

  const audio = new Uint8Array([1, 2, 3]);
  synthesizer.deliver(audio);
  synthesizer.settle({ kind: "completed" });
  await flushed;

  const [chunk, done] = await take(session.events, 2);
  assert.deepEqual(chunk, {
    type: "audio",
    chunk: { data: audio, encoding: "mulaw", sampleRate: 8000, timestampMs: 0 },
  });
  assert.deepEqual(done, { type: "done", characterCount: "Namaste, aap kaise hain?".length });
});

test("a rate Azure cannot produce is converted from 16 kHz PCM, across split samples", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk, "mulaw", 16_000);
  await session.speak("hi");
  const flushed = session.flush();
  await settle();
  const synthesizer = synthesizers[0];
  assert.ok(synthesizer);
  assert.equal(synthesizer.options.format, "Raw16Khz16BitMonoPcm");

  // Two samples of 1000, split mid-sample across the chunks.
  synthesizer.deliver(new Uint8Array([0xe8, 0x03, 0xe8]));
  synthesizer.deliver(new Uint8Array([0x03]));
  synthesizer.settle({ kind: "completed" });
  await flushed;

  const audio = (await take(session.events, 2)).map((event) =>
    event.type === "audio" ? Array.from(event.chunk.data) : event.type,
  );
  const sample = linearToMulawSample(1000);
  assert.deepEqual(audio, [[sample], [sample]], "the split sample is rejoined, not shifted");
});

test("PCM at the leg's own rate still keeps whole samples across split chunks", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk, "linear16", 8000);
  await session.speak("hi");
  const flushed = session.flush();
  await settle();
  const synthesizer = synthesizers[0];
  assert.ok(synthesizer);
  assert.equal(synthesizer.options.format, "Raw8Khz16BitMonoPcm");

  synthesizer.deliver(new Uint8Array([0xe8, 0x03, 0xe8]));
  synthesizer.deliver(new Uint8Array([0x03]));
  synthesizer.settle({ kind: "completed" });
  await flushed;

  const audio = (await take(session.events, 2)).map((event) =>
    event.type === "audio" ? Array.from(event.chunk.data) : event.type,
  );
  assert.deepEqual(audio, [
    [0xe8, 0x03],
    [0xe8, 0x03],
  ]);
});

test("cancel closes the synthesizer, drops its late audio, and the next turn opens another", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk);
  await session.speak("A long answer");
  const flushed = session.flush();
  await settle();
  const first = synthesizers[0];
  assert.ok(first);

  await session.speak("queued but never spoken");
  await session.cancel();
  await flushed;
  assert.equal(first.isClosed, true);
  first.deliver(new Uint8Array([9, 9]));

  await session.speak("Sure.");
  const next = session.flush();
  await settle();
  const second = synthesizers[1];
  assert.ok(second, "a fresh synthesizer serves the next turn");
  assert.match(second.ssml[0] ?? "", /Sure\./);
  assert.doesNotMatch(second.ssml[0] ?? "", /queued/);
  second.deliver(new Uint8Array([7]));
  second.settle({ kind: "completed" });
  await next;

  assert.deepEqual(await take(session.events, 2), [
    {
      type: "audio",
      chunk: { data: new Uint8Array([7]), encoding: "mulaw", sampleRate: 8000, timestampMs: 0 },
    },
    { type: "done", characterCount: 5 },
  ]);
});

test("a flush started while another is synthesising waits its turn, so both are heard", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk);
  await session.speak("The reply.");
  const reply = session.flush();
  await settle();
  await session.speak("Are you there?");
  const prompt = session.flush();
  await settle();

  const synthesizer = synthesizers[0];
  assert.ok(synthesizer);
  assert.equal(synthesizer.ssml.length, 1, "the second waits for the first to finish");
  synthesizer.deliver(new Uint8Array([1]));
  synthesizer.settle({ kind: "completed" });
  await reply;
  await settle();

  assert.equal(synthesizer.ssml.length, 2);
  assert.match(synthesizer.ssml[1] ?? "", /Are you there\?/);
  synthesizer.deliver(new Uint8Array([2]));
  synthesizer.settle({ kind: "completed" });
  await prompt;

  assert.deepEqual(
    (await take(session.events, 4)).map((event) =>
      event.type === "audio" ? Array.from(event.chunk.data) : event,
    ),
    [
      [1],
      { type: "done", characterCount: "The reply.".length },
      [2],
      { type: "done", characterCount: "Are you there?".length },
    ],
  );
});

test("cancel also drops a flush still waiting behind the one it interrupts", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk);
  await session.speak("First.");
  const first = session.flush();
  await settle();
  await session.speak("Second.");
  const second = session.flush();
  await settle();

  await session.cancel();
  await Promise.all([first, second]);
  assert.equal(synthesizers.length, 1, "no synthesizer is opened for the dropped flush");
  assert.equal(synthesizers[0]?.ssml.length, 1);
});

test("a failed synthesis is reported as an error event", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const session = await openSession(sdk);
  await session.speak("hello");
  const flushed = session.flush();
  await settle();
  synthesizers[0]?.settle({ kind: "failed", failure: "credentials", details: "401" });
  await flushed;
  const [event] = await take(session.events, 1);
  assert.equal(event?.type === "error" ? event.error.code : undefined, "credential_missing");
});

test("aborting the call closes the synthesizer and ends the stream", async () => {
  const { sdk, synthesizers } = fakeSdk();
  const controller = new AbortController();
  const session = await openSession(sdk, "mulaw", 8000, controller.signal);
  await session.speak("hello");
  const flushed = session.flush();
  await settle();
  controller.abort();
  await flushed;
  assert.equal(synthesizers[0]?.isClosed, true);
  assert.deepEqual(await take(session.events, 1), []);
});

function scriptVoices(t: TestContext, json: JsonValue) {
  const sent: { url: string; key: string | null }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    sent.push({
      url: String(input),
      key: new Headers(init?.headers).get("ocp-apim-subscription-key"),
    });
    return Response.json(json);
  });
  return sent;
}

test("voices come from the region's list, neural and usable only", async (t) => {
  const sent = scriptVoices(t, [
    {
      ShortName: "hi-IN-SwaraNeural",
      DisplayName: "Swara",
      LocalName: "स्वरा",
      Locale: "hi-IN",
      Gender: "Female",
      VoiceType: "Neural",
      Status: "GA",
    },
    {
      ShortName: "en-US-AvaMultilingualNeural",
      DisplayName: "Ava Multilingual",
      LocalName: "Ava Multilingual",
      Locale: "en-US",
      SecondaryLocaleList: ["hi-IN", "fr-FR"],
      Gender: "Female",
      VoiceType: "Neural",
      Status: "Preview",
    },
    {
      ShortName: "en-US-Old",
      DisplayName: "Old",
      Locale: "en-US",
      Gender: "Male",
      VoiceType: "Neural",
      Status: "Deprecated",
    },
    {
      ShortName: "en-US-Standard",
      DisplayName: "Standard",
      Locale: "en-US",
      Gender: "Male",
      VoiceType: "Standard",
      Status: "GA",
    },
  ]);

  const adapter = createAzureSynthesizerAdapter(fakeSdk().sdk);
  const voices = await adapter.listVoices({ credentials });
  assert.ok(voices.ok);
  assert.deepEqual(voices.value, [
    { id: "hi-IN-SwaraNeural", name: "Swara (स्वरा)", languages: ["hi-IN"], gender: "female" },
    {
      id: "en-US-AvaMultilingualNeural",
      name: "Ava Multilingual",
      languages: ["en-US", "hi-IN", "fr-FR"],
      gender: "female",
    },
  ]);
  assert.deepEqual(sent, [
    {
      url: "https://centralindia.tts.speech.microsoft.com/cognitiveservices/voices/list",
      key: "azure-key",
    },
  ]);
});

test("a voice list in an unknown shape is a provider error", async (t) => {
  scriptVoices(t, { voices: [] });
  const voices = await createAzureSynthesizerAdapter(fakeSdk().sdk).listVoices({ credentials });
  assert.equal(voices.ok ? undefined : voices.error.code, "provider_error");
});
