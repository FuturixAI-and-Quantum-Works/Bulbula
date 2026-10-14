import assert from "node:assert/strict";
import { test } from "node:test";
import type { protos } from "@google-cloud/speech";
import type { TranscriberConfig } from "@voxai/core";
import {
  dummyServiceAccountJson,
  fakeGrpcStream,
  settle,
  type FakeGrpcStream,
  type GrpcFailure,
} from "../testing/fake-grpc";
import type { TranscriberSession, TranscriptEvent } from "../types";
import {
  FORCE_ROTATE_AFTER_MS,
  MAX_AUDIO_BYTES_PER_REQUEST,
  ROTATE_AFTER_MS,
  TAIL_LIMIT_MS,
  audioRequests,
  buildConfigRequest,
  createGoogleTranscriberAdapter,
  probeGoogleSpeech,
  type ConnectRecognizer,
  type SpeechLocation,
} from "./google";

type Request = protos.google.cloud.speech.v2.IStreamingRecognizeRequest;
type Response = protos.google.cloud.speech.v2.IStreamingRecognizeResponse;
type Call = FakeGrpcStream<Request, Response>;

const config = {
  provider: "google",
  model: "telephony",
  languageHints: [],
  keywords: [],
  endpointingMs: 300,
  vadThreshold: 0.5,
  vadPrefixPaddingMs: 300,
  noiseReduction: false,
} satisfies TranscriberConfig;

const credentials = { serviceAccountJson: dummyServiceAccountJson, projectId: "billing-project" };

/** 8 kHz μ-law is 8 bytes per millisecond. */
const BYTES_PER_SECOND = 8000;

function fakeConnection() {
  const streams: Call[] = [];
  const locations: SpeechLocation[] = [];
  let listedParent: string | undefined;
  let listFailure: GrpcFailure | undefined;
  const connect: ConnectRecognizer = (_account, location) => {
    locations.push(location);
    return {
      openStream() {
        const opened = fakeGrpcStream<Request, Response>();
        streams.push(opened);
        return opened;
      },
      async listRecognizers(parent) {
        listedParent = parent;
        if (listFailure !== undefined)
          throw Object.assign(new Error(listFailure.details), listFailure);
      },
      async close() {},
    };
  };
  return {
    connect,
    streams,
    locations,
    listedParent: () => listedParent,
    failListing: (failure: GrpcFailure) => {
      listFailure = failure;
    },
  };
}

function stream(streams: readonly Call[], index: number) {
  const found = streams[index];
  assert.ok(found, `stream ${index} should exist`);
  return found;
}

async function openSession(model = "telephony", signal = new AbortController().signal) {
  const fake = fakeConnection();
  const adapter = createGoogleTranscriberAdapter(fake.connect);
  const session = await adapter.open({
    config: { ...config, model },
    credentials,
    encoding: "mulaw",
    sampleRate: 8000,
    signal,
  });
  assert.equal(session.ok, true, "session should open");
  if (!session.ok) throw new Error("unreachable");
  const events: TranscriptEvent[] = [];
  const drained = (async () => {
    for await (const event of session.value.events) events.push(event);
  })();
  return { ...fake, session: session.value, events, drained };
}

function seconds(value: number) {
  return { seconds: String(Math.floor(value)), nanos: Math.round((value % 1) * 1e9) };
}

/** Writes whole seconds of μ-law, each second filled with its own index so replays are traceable. */
async function writeSeconds(session: TranscriberSession, from: number, count: number) {
  for (let second = from; second < from + count; second += 1) {
    await session.write({
      data: new Uint8Array(BYTES_PER_SECOND).fill(second % 256),
      encoding: "mulaw",
      sampleRate: 8000,
      timestampMs: second * 1000,
    });
  }
}

function audioBytes(requests: readonly Request[]): Uint8Array[] {
  return requests.flatMap((request) =>
    request.audio instanceof Uint8Array ? [request.audio] : [],
  );
}

function audioSeconds(requests: readonly Request[]): number[] {
  // Each second's bytes carry its index, so the first byte of each request names it.
  return [...new Set(audioBytes(requests).map((bytes) => bytes[0]))].filter(
    (value): value is number => value !== undefined,
  );
}

// ------------------------------------------------------------ first request

test("the first request names the implicit recognizer and decodes μ-law explicitly", () => {
  const request = buildConfigRequest({
    config,
    projectId: "billing-project",
    encoding: "mulaw",
    sampleRate: 8000,
  });
  assert.deepEqual(request, {
    recognizer: "projects/billing-project/locations/global/recognizers/_",
    streamingConfig: {
      config: {
        explicitDecodingConfig: { encoding: "MULAW", sampleRateHertz: 8000, audioChannelCount: 1 },
        model: "telephony",
        languageCodes: ["en-US"],
        features: { enableAutomaticPunctuation: true },
      },
      streamingFeatures: { interimResults: true, enableVoiceActivityEvents: true },
    },
  });
});

test("linear16 is LINEAR16, and the language and its hints become the language codes", () => {
  const request = buildConfigRequest({
    config: { ...config, language: "hi-IN", languageHints: ["en-IN", "hi-IN"] },
    projectId: "p",
    encoding: "linear16",
    sampleRate: 16000,
  });
  const recognition = request.streamingConfig?.config;
  assert.deepEqual(recognition?.explicitDecodingConfig, {
    encoding: "LINEAR16",
    sampleRateHertz: 16000,
    audioChannelCount: 1,
  });
  assert.deepEqual(recognition?.languageCodes, ["hi-IN", "en-IN"]);
});

test("Chirp models use their regional recognizer, and v1 model names map to v2", () => {
  const recognizerFor = (model: string) =>
    buildConfigRequest({
      config: { ...config, model },
      projectId: "p",
      encoding: "mulaw",
      sampleRate: 8000,
    });
  assert.equal(recognizerFor("chirp_3").recognizer, "projects/p/locations/us/recognizers/_");
  assert.equal(
    recognizerFor("chirp_2").recognizer,
    "projects/p/locations/us-central1/recognizers/_",
  );
  assert.equal(recognizerFor("latest_long").streamingConfig?.config?.model, "long");
  assert.equal(
    recognizerFor("latest_short").recognizer,
    "projects/p/locations/global/recognizers/_",
  );
});

test("a session connects to the model's location", async () => {
  const { locations, session } = await openSession("chirp_3");
  assert.deepEqual(locations, ["us"]);
  await session.close();
});

test("the project comes from the form's field rather than the key file", async () => {
  const { streams, session } = await openSession();
  assert.equal(
    stream(streams, 0).requests[0]?.recognizer,
    "projects/billing-project/locations/global/recognizers/_",
  );
  await session.close();
});

test("an invalid service account fails the open before any call is made", async () => {
  const fake = fakeConnection();
  const adapter = createGoogleTranscriberAdapter(fake.connect);
  const session = await adapter.open({
    config,
    credentials: { serviceAccountJson: "{", projectId: "p" },
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(session.ok, false);
  if (session.ok) return;
  assert.equal(session.error.code, "credential_missing");
  assert.equal(fake.streams.length, 0);
});

// -------------------------------------------------------------------- audio

test("audio is split at 15,360 bytes per request", () => {
  const requests = audioRequests(new Uint8Array(40_000));
  assert.deepEqual(
    requests.map((request) => (request.audio instanceof Uint8Array ? request.audio.length : 0)),
    [
      MAX_AUDIO_BYTES_PER_REQUEST,
      MAX_AUDIO_BYTES_PER_REQUEST,
      40_000 - 2 * MAX_AUDIO_BYTES_PER_REQUEST,
    ],
  );
});

test("written audio follows the config request, split to the limit", async () => {
  const { streams, session } = await openSession();
  await session.write({
    data: new Uint8Array(20_000),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 0,
  });
  const requests = stream(streams, 0).requests;
  assert.ok(requests[0]?.streamingConfig, "config goes first");
  assert.deepEqual(
    audioBytes(requests.slice(1)).map((bytes) => bytes.length),
    [MAX_AUDIO_BYTES_PER_REQUEST, 20_000 - MAX_AUDIO_BYTES_PER_REQUEST],
  );
  await session.close();
});

// ---------------------------------------------------------------- responses

test("activity, interim and final responses map onto transcript events", async () => {
  const { streams, session, events } = await openSession();
  const call = stream(streams, 0);
  await writeSeconds(session, 0, 3);

  call.respond({
    speechEventType: "SPEECH_ACTIVITY_BEGIN",
    speechEventOffset: seconds(0.4),
    results: [],
  });
  call.respond({
    speechEventType: "SPEECH_EVENT_TYPE_UNSPECIFIED",
    results: [
      {
        alternatives: [{ transcript: "hello", confidence: 0 }],
        isFinal: false,
        resultEndOffset: seconds(1),
      },
      { alternatives: [{ transcript: " there" }], isFinal: false, resultEndOffset: seconds(1.2) },
    ],
  });
  call.respond({
    results: [
      {
        alternatives: [{ transcript: " Hello there.", confidence: 0.92 }],
        isFinal: true,
        resultEndOffset: seconds(1.5),
        languageCode: "en-us",
      },
    ],
  });
  call.respond({ speechEventType: "SPEECH_ACTIVITY_END", speechEventOffset: seconds(1.6) });
  call.respond({
    results: [
      { alternatives: [{ transcript: "Bye." }], isFinal: true, resultEndOffset: seconds(2.5) },
    ],
  });
  await settle();

  assert.deepEqual(events, [
    { type: "speech_started", timestampMs: 400 },
    { type: "partial", text: "hello there", timestampMs: 1200, confidence: 0 },
    {
      type: "final",
      text: "Hello there.",
      timestampMs: 1500,
      audioDurationMs: 1500,
      confidence: 0.92,
      language: "en-us",
    },
    { type: "final", text: "Bye.", timestampMs: 2500, audioDurationMs: 1000 },
  ]);
  await session.close();
});

test("finish half-closes the call and the events end once Google does", async () => {
  const { streams, session, events, drained } = await openSession();
  const call = stream(streams, 0);
  await session.finish();
  assert.equal(call.isEnded(), true);
  call.respond({
    results: [
      { alternatives: [{ transcript: "last words" }], isFinal: true, resultEndOffset: seconds(1) },
    ],
  });
  call.complete();
  await drained;
  assert.equal(events.at(-1)?.type, "final");
});

test("a failed call becomes an error event that says what to fix", async () => {
  const { streams, events, drained } = await openSession();
  stream(streams, 0).fail({ code: 16, details: "Request had invalid authentication credentials." });
  await drained;
  assert.equal(events.length, 1);
  const event = events[0];
  assert.equal(event?.type, "error");
  if (event?.type !== "error") return;
  assert.equal(event.error.code, "credential_missing");
  assert.match(event.error.message, /invalid authentication credentials/);
});

test("aborting cancels the call and ends the events", async () => {
  const controller = new AbortController();
  const { streams, drained } = await openSession("telephony", controller.signal);
  controller.abort();
  await drained;
  assert.equal(stream(streams, 0).isCancelled(), true);
});

// ----------------------------------------------------------------- rotation

test("between utterances, the call rotates at 4.5 minutes and replays only unfinalised audio", async () => {
  const { streams, session, events } = await openSession();
  const first = stream(streams, 0);
  const rotateAtSecond = ROTATE_AFTER_MS / 1000;

  await writeSeconds(session, 0, rotateAtSecond);
  first.respond({
    results: [
      {
        alternatives: [{ transcript: "Earlier speech." }],
        isFinal: true,
        resultEndOffset: seconds(rotateAtSecond - 2),
      },
    ],
  });
  await settle();
  assert.equal(streams.length, 1, "no rotation before the limit is crossed by a write");

  await writeSeconds(session, rotateAtSecond, 1);
  assert.equal(first.isCancelled(), true, "the old call is abandoned, not flushed");
  const second = stream(streams, 1);
  assert.ok(second.requests[0]?.recognizer, "the new call starts with its config");
  assert.deepEqual(
    audioSeconds(second.requests),
    [rotateAtSecond - 2, rotateAtSecond - 1, rotateAtSecond].map((value) => value % 256),
    "the two seconds after the last final are replayed, then the new audio",
  );

  second.respond({
    results: [
      {
        alternatives: [{ transcript: "Later speech." }],
        isFinal: true,
        resultEndOffset: seconds(2.5),
      },
    ],
  });
  await settle();
  const finals = events.filter((event) => event.type === "final");
  assert.deepEqual(
    finals.map((event) => event.timestampMs),
    [(rotateAtSecond - 2) * 1000, (rotateAtSecond - 2 + 2.5) * 1000],
    "the new call's offsets continue the session's timeline",
  );
  await session.close();
});

test("mid-utterance, rotation waits for the hard limit and replays at most the tail limit", async () => {
  const { streams, session } = await openSession();
  const first = stream(streams, 0);
  first.respond({ speechEventType: "SPEECH_ACTIVITY_BEGIN", speechEventOffset: seconds(1) });
  await settle();

  await writeSeconds(session, 0, ROTATE_AFTER_MS / 1000 + 5);
  assert.equal(streams.length, 1, "an utterance in progress holds the rotation");

  const forceAtSecond = FORCE_ROTATE_AFTER_MS / 1000;
  await writeSeconds(
    session,
    ROTATE_AFTER_MS / 1000 + 5,
    forceAtSecond - ROTATE_AFTER_MS / 1000 - 5 + 1,
  );
  assert.equal(streams.length, 2, "the hard limit rotates regardless");
  const replayed = audioSeconds(stream(streams, 1).requests);
  const tailSeconds = TAIL_LIMIT_MS / 1000;
  assert.equal(replayed.length, tailSeconds + 1, "the tail limit of audio, then the new second");
  assert.equal(replayed[0], (forceAtSecond - tailSeconds) % 256);
  await session.close();
});

test("late responses from a rotated call are dropped", async () => {
  const { streams, session, events } = await openSession();
  await writeSeconds(session, 0, ROTATE_AFTER_MS / 1000 + 1);
  assert.equal(streams.length, 2);
  stream(streams, 0).respond({
    results: [
      { alternatives: [{ transcript: "stale" }], isFinal: true, resultEndOffset: seconds(1) },
    ],
  });
  await settle();
  assert.deepEqual(events, []);
  await session.close();
});

// -------------------------------------------------------------------- probe

test("the probe lists one page of recognizers in the project", async () => {
  const fake = fakeConnection();
  const result = await probeGoogleSpeech(credentials, fake.connect);
  assert.equal(result.ok, true);
  assert.equal(fake.listedParent(), "projects/billing-project/locations/global");
});

test("the probe reports a rejected service account", async () => {
  const fake = fakeConnection();
  fake.failListing({ code: 7, details: "Permission denied on resource project." });
  const result = await probeGoogleSpeech(credentials, fake.connect);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, "credential_missing");
});
