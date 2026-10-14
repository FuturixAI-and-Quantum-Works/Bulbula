import assert from "node:assert/strict";
import { test } from "node:test";
import type { protos } from "@google-cloud/text-to-speech";
import type { SynthesizerConfig } from "@voxai/core";
import {
  dummyServiceAccountJson,
  fakeGrpcStream,
  settle,
  type FakeGrpcStream,
  type GrpcFailure,
} from "../testing/fake-grpc";
import type { SynthesisEvent } from "../types";
import {
  buildConfigRequest,
  createGoogleSynthesizerAdapter,
  mapVoices,
  stripWavHeader,
  type ConnectSynthesizer,
} from "./google";

type Request = protos.google.cloud.texttospeech.v1.IStreamingSynthesizeRequest;
type Response = protos.google.cloud.texttospeech.v1.IStreamingSynthesizeResponse;
type GoogleVoice = protos.google.cloud.texttospeech.v1.IVoice;
type Call = FakeGrpcStream<Request, Response>;

const config = {
  provider: "google",
  model: "chirp-3-hd",
  voiceId: "en-US-Chirp3-HD-Charon",
  stream: true,
  bufferSize: 220,
  speed: 1.25,
  caching: false,
} satisfies SynthesizerConfig;

const credentials = { serviceAccountJson: dummyServiceAccountJson };

function fakeConnection(voices: readonly GoogleVoice[] = [], listFailure?: GrpcFailure) {
  const streams: Call[] = [];
  const connect: ConnectSynthesizer = () => ({
    openStream() {
      const opened = fakeGrpcStream<Request, Response>();
      streams.push(opened);
      return opened;
    },
    async listVoices() {
      if (listFailure !== undefined)
        throw Object.assign(new Error(listFailure.details), listFailure);
      return voices;
    },
    async close() {},
  });
  return { connect, streams };
}

function call(streams: readonly Call[], index: number) {
  const found = streams[index];
  assert.ok(found, `call ${index} should exist`);
  return found;
}

async function openSession(signal = new AbortController().signal) {
  const fake = fakeConnection();
  const adapter = createGoogleSynthesizerAdapter(fake.connect);
  const session = await adapter.open({
    config,
    credentials,
    encoding: "mulaw",
    sampleRate: 8000,
    language: "en-IN",
    signal,
  });
  assert.equal(session.ok, true, "session should open");
  if (!session.ok) throw new Error("unreachable");
  const events: SynthesisEvent[] = [];
  const drained = (async () => {
    for await (const event of session.value.events) events.push(event);
  })();
  return { ...fake, session: session.value, events, drained };
}

function audio(...bytes: number[]): Response {
  return { audioContent: Uint8Array.from(bytes) };
}

/** Each event as a short label, so a sequence reads at a glance. */
function labels(events: readonly SynthesisEvent[]): string[] {
  return events.map((event) => {
    if (event.type === "audio") return `audio:${[...event.chunk.data].join(",")}`;
    if (event.type === "done") return `done:${event.characterCount}`;
    return `error:${event.error.code}`;
  });
}

// ------------------------------------------------------------ first request

test("μ-law asks for MULAW, at the leg's rate and the agent's speed, in the voice's own locale", () => {
  assert.deepEqual(
    buildConfigRequest({ config, encoding: "mulaw", sampleRate: 8000, language: "en-IN" }),
    {
      streamingConfig: {
        voice: { name: "en-US-Chirp3-HD-Charon", languageCode: "en-US" },
        streamingAudioConfig: { audioEncoding: "MULAW", sampleRateHertz: 8000, speakingRate: 1.25 },
      },
    },
  );
});

test("linear16 asks for headerless PCM, and the agent's language fills in for a voice with no locale", () => {
  const request = buildConfigRequest({
    config: { ...config, voiceId: "Chirp3-HD-Charon" },
    encoding: "linear16",
    sampleRate: 16000,
    language: "hi-IN",
  });
  assert.equal(request.streamingConfig?.streamingAudioConfig?.audioEncoding, "PCM");
  assert.equal(request.streamingConfig?.voice?.languageCode, "hi-IN");
});

test("a WAV header is stripped and raw audio passes through", () => {
  const header = new Uint8Array(44);
  header.set([0x52, 0x49, 0x46, 0x46]);
  const withHeader = new Uint8Array([...header, 7, 8, 9]);
  assert.deepEqual([...stripWavHeader(withHeader)], [7, 8, 9]);
  assert.deepEqual([...stripWavHeader(Uint8Array.from([1, 2, 3]))], [1, 2, 3]);
});

test("a voice that cannot stream is refused at open", async () => {
  const fake = fakeConnection();
  const adapter = createGoogleSynthesizerAdapter(fake.connect);
  const session = await adapter.open({
    config: { ...config, voiceId: "en-US-Neural2-A" },
    credentials,
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(session.ok, false);
  if (session.ok) return;
  assert.equal(session.error.code, "invalid_input");
  assert.equal(fake.streams.length, 0);
});

// ---------------------------------------------------------------- utterances

test("an utterance is one call: config, then each fragment, half-closed on flush, done when it ends", async () => {
  const { streams, session, events } = await openSession();
  assert.equal(streams.length, 0, "no call until there is text");

  await session.speak("Hello ");
  await session.speak("");
  await session.speak("world.");
  await session.flush();

  const first = call(streams, 0);
  assert.deepEqual(first.requests.slice(1), [
    { input: { text: "Hello " } },
    { input: { text: "world." } },
  ]);
  assert.ok(first.requests[0]?.streamingConfig, "the config goes first");
  assert.equal(first.isEnded(), true);

  first.respond(audio(1, 2));
  first.respond({ audioContent: new Uint8Array(0) });
  first.respond(audio(3));
  first.complete();
  await settle();
  assert.deepEqual(labels(events), ["audio:1,2", "audio:3", "done:12"]);
  await session.close();
});

test("the next utterance opens its own call and plays after the previous one", async () => {
  const { streams, session, events } = await openSession();
  await session.speak("One.");
  await session.flush();
  await session.speak("Two.");
  await session.flush();
  assert.equal(streams.length, 2);

  call(streams, 1).respond(audio(2));
  call(streams, 1).complete();
  await settle();
  assert.deepEqual(events, [], "the second utterance waits for the first");

  call(streams, 0).respond(audio(1));
  call(streams, 0).complete();
  await settle();
  assert.deepEqual(labels(events), ["audio:1", "done:4", "audio:2", "done:4"]);
  await session.close();
});

test("cancel abandons the call, drops its late audio, and the next utterance still plays", async () => {
  const { streams, session, events } = await openSession();
  await session.speak("A long answer.");
  await session.flush();
  const first = call(streams, 0);
  first.respond(audio(1));
  await settle();

  await session.cancel();
  assert.equal(first.isCancelled(), true);
  // The cancelled call has not ended, and the next utterance must not wait for it.
  await session.speak("Sorry?");
  await session.flush();
  call(streams, 1).respond(audio(9));
  call(streams, 1).complete();
  await settle();
  assert.deepEqual(labels(events), ["audio:1", "audio:9", "done:6"]);

  first.respond(audio(2));
  await settle();
  assert.deepEqual(labels(events), ["audio:1", "audio:9", "done:6"], "late audio is dropped");
  await session.close();
});

test("text after an unflushed utterance's call ended opens a new call rather than writing to the dead one", async () => {
  const { streams, session, events } = await openSession();
  await session.speak("A stale turn, never flushed.");
  const stale = call(streams, 0);
  stale.fail({ code: 4, details: "Stream idle for too long." });
  await settle();

  await session.speak("The next reply.");
  await session.flush();
  assert.equal(streams.length, 2, "the next reply gets its own call");
  const next = call(streams, 1);
  assert.deepEqual(next.requests.slice(1), [{ input: { text: "The next reply." } }]);
  next.respond(audio(5));
  next.complete();
  await settle();
  assert.deepEqual(labels(events), ["error:provider_timeout", "audio:5", "done:15"]);
  await session.close();
});

test("cancel drops audio already queued for the consumer", async () => {
  const fake = fakeConnection();
  const opened = await createGoogleSynthesizerAdapter(fake.connect).open({
    config,
    credentials,
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.ok(opened.ok);
  const session = opened.value;
  await session.speak("Interrupted.");
  await session.flush();
  call(fake.streams, 0).respond(audio(1));
  call(fake.streams, 0).respond(audio(2));
  await settle();

  await session.cancel();
  await session.speak("After.");
  await session.flush();
  call(fake.streams, 1).respond(audio(9));
  call(fake.streams, 1).complete();
  await settle();

  const iterator = session.events[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.deepEqual(labels(first.done === true ? [] : [first.value]), ["audio:9"]);
  await session.close();
});

test("a PCM sample split across responses is rejoined", async () => {
  const fake = fakeConnection();
  const opened = await createGoogleSynthesizerAdapter(fake.connect).open({
    config,
    credentials,
    encoding: "linear16",
    sampleRate: 16000,
    signal: new AbortController().signal,
  });
  assert.ok(opened.ok);
  const events: SynthesisEvent[] = [];
  void (async () => {
    for await (const event of opened.value.events) events.push(event);
  })();
  await opened.value.speak("hi");
  await opened.value.flush();
  // Two samples of 1000, split mid-sample.
  call(fake.streams, 0).respond(audio(0xe8, 0x03, 0xe8));
  call(fake.streams, 0).respond(audio(0x03));
  call(fake.streams, 0).complete();
  await settle();
  assert.deepEqual(labels(events), ["audio:232,3", "audio:232,3", "done:2"]);
  await opened.value.close();
});

test("a failed call becomes an error event", async () => {
  const { streams, session, events } = await openSession();
  await session.speak("Hi.");
  await session.flush();
  call(streams, 0).fail({ code: 3, details: "Voice does not support streaming." });
  await settle();
  assert.deepEqual(labels(events), ["error:provider_error"]);
  await session.close();
});

test("aborting cancels the call and ends the events", async () => {
  const controller = new AbortController();
  const { streams, session, drained } = await openSession(controller.signal);
  await session.speak("Hi.");
  controller.abort();
  await drained;
  assert.equal(call(streams, 0).isCancelled(), true);
});

// -------------------------------------------------------------------- voices

test("only Chirp 3 HD voices are listed, with their languages and gender", () => {
  assert.deepEqual(
    mapVoices([
      { name: "en-US-Chirp3-HD-Charon", languageCodes: ["en-US"], ssmlGender: "MALE" },
      { name: "en-US-Neural2-A", languageCodes: ["en-US"], ssmlGender: "MALE" },
      { name: "hi-IN-Chirp3-HD-Aoede", languageCodes: ["hi-IN"], ssmlGender: "FEMALE" },
      { name: "en-GB-Chirp3-HD-Orus", ssmlGender: "SSML_VOICE_GENDER_UNSPECIFIED" },
    ]),
    [
      {
        id: "en-US-Chirp3-HD-Charon",
        name: "en-US-Chirp3-HD-Charon",
        languages: ["en-US"],
        gender: "male",
      },
      {
        id: "hi-IN-Chirp3-HD-Aoede",
        name: "hi-IN-Chirp3-HD-Aoede",
        languages: ["hi-IN"],
        gender: "female",
      },
      { id: "en-GB-Chirp3-HD-Orus", name: "en-GB-Chirp3-HD-Orus" },
    ],
  );
});

test("listing voices goes through the client and reports a rejected account", async () => {
  const listed = await createGoogleSynthesizerAdapter(
    fakeConnection([{ name: "en-US-Chirp3-HD-Charon" }]).connect,
  ).listVoices({ credentials });
  assert.equal(listed.ok, true);
  if (listed.ok)
    assert.deepEqual(
      listed.value.map((voice) => voice.id),
      ["en-US-Chirp3-HD-Charon"],
    );

  const refused = await createGoogleSynthesizerAdapter(
    fakeConnection([], { code: 16, details: "Invalid JWT signature." }).connect,
  ).listVoices({ credentials });
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.equal(refused.error.code, "credential_missing");
});
