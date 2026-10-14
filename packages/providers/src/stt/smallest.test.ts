import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { TranscriberConfig } from "@voxai/core";
import { installFakeWebSocket, onlySocket, replay, settle, take } from "../testing/fake-socket";
import { canVerify } from "../verify";
import { transcriberFor } from "./registry";
import {
  buildSocketUrl,
  parseServerMessage,
  smallestEvents,
  type SmallestTranscription,
} from "./smallest";

/**
 * Tests for the Smallest Pulse transcriber.
 *
 * Frames follow the shapes in Smallest's speech-to-text reference (checked
 * 2026-10-14). The reference shows no recorded payloads, so these are built from its
 * field list.
 */

const config = {
  provider: "smallest",
  model: "pulse",
  language: "hi-IN",
  languageHints: [],
  keywords: [],
  endpointingMs: 300,
  vadThreshold: 0.5,
  vadPrefixPaddingMs: 300,
  noiseReduction: false,
} satisfies TranscriberConfig;

let restoreSocket: () => void = () => {};

beforeEach(() => {
  restoreSocket = installFakeWebSocket();
});

afterEach(() => {
  restoreSocket();
});

async function openSession(encoding: "mulaw" | "linear16" = "mulaw", sampleRate = 8000) {
  const adapter = transcriberFor("smallest");
  assert.ok(adapter, "smallest must be registered");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "sm-key" },
    encoding,
    sampleRate,
    signal: new AbortController().signal,
  });
  if (!session.ok) throw new Error("session should open");
  return { session: session.value, socket: onlySocket() };
}

function transcription(fields: Omit<SmallestTranscription, "type">): string {
  return JSON.stringify({ type: "transcription", session_id: "s1", ...fields });
}

function socketQuery(transcriber: TranscriberConfig): URLSearchParams {
  return new URL(buildSocketUrl({ config: transcriber, encoding: "linear16", sampleRate: 16000 }))
    .searchParams;
}

// ------------------------------------------------------------- the session

test("open: the key goes as a Bearer handshake header and never in the URL", async () => {
  const { socket } = await openSession();
  assert.deepEqual(socket.headers, { Authorization: "Bearer sm-key" });
  assert.equal(socket.url.includes("sm-key"), false);
  const url = new URL(socket.url);
  assert.equal(url.host, "api.smallest.ai");
  assert.equal(url.pathname, "/waves/v1/stt/live");
});

test("open: Twilio's 8kHz mu-law is declared as-is, since the server does not resample", async () => {
  const query = new URL((await openSession("mulaw", 8000)).socket.url).searchParams;
  assert.equal(query.get("encoding"), "mulaw");
  assert.equal(query.get("sample_rate"), "8000");
  assert.equal(query.get("model"), "pulse");
});

test("open: a missing key fails before any socket is opened", async () => {
  const result = await transcriberFor("smallest")?.open({
    config,
    credentials: {},
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(result?.ok === false ? result.error.code : "", "credential_missing");
});

test("write: caller audio is forwarded as binary in the leg's format", async () => {
  const { session, socket } = await openSession();
  await session.write({
    data: new Uint8Array([0xff, 0x7f, 0x10]),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 0,
  });
  assert.deepEqual(socket.sentBinary(), [new Uint8Array([0xff, 0x7f, 0x10])]);
});

test("finish: sends close_stream, which flushes the last transcript", async () => {
  const { session, socket } = await openSession();
  await session.finish();
  assert.deepEqual(socket.sentJson(), [{ type: "close_stream" }]);
});

test("events: onset, partial, final and pulse-2's end of turn arrive in order", async () => {
  const { session, socket } = await openSession();
  socket.receive('{"type":"speech_started","session_id":"s1","timestamp":0.32}');
  socket.receive(
    transcription({
      transcript: "my order",
      is_final: false,
      words: [
        { word: "my", start: 0.4, end: 0.56, confidence: 0.9 },
        { word: "order", start: 0.6, end: 0.88, confidence: 0.9 },
      ],
    }),
  );
  socket.receive('{"type":"speech_ended","session_id":"s1","timestamp":1.3}');
  socket.receive(
    transcription({
      transcript: "my order number",
      transcription: "my order number",
      is_final: true,
      is_last: false,
      language: "en",
      eot_finalized: true,
      words: [
        { word: "my", start: 0.4, end: 0.56 },
        { word: "order", start: 0.6, end: 0.88 },
        { word: "number", start: 0.9, end: 1.24 },
      ],
    }),
  );
  socket.close();
  await settle();

  assert.deepEqual(await take(session.events, 10), [
    { type: "speech_started", timestampMs: 320 },
    { type: "partial", text: "my order", timestampMs: 880 },
    {
      type: "final",
      text: "my order number",
      timestampMs: 1240,
      audioDurationMs: 840,
      language: "en",
    },
    { type: "turn_end", timestampMs: 1240 },
  ]);
});

test("events: a final without eot_finalized does not end the turn", async () => {
  const events = await take(
    smallestEvents(replay([transcription({ transcript: "hello", is_final: true, is_last: true })])),
    5,
  );
  assert.deepEqual(
    events.map((event) => event.type),
    ["final"],
  );
});

test("events: an empty partial is not forwarded, since it would read as speech", async () => {
  const events = await take(
    smallestEvents(replay([transcription({ transcript: "", is_final: false })])),
    5,
  );
  assert.deepEqual(events, []);
});

test("events: an error frame becomes an error event with the provider's message", async () => {
  const [event] = await take(
    smallestEvents(
      replay([
        '{"type":"error","status":"error","message":"Language not supported","error_code":"LANGUAGE_NOT_SUPPORTED_BY_MODEL"}',
      ]),
    ),
    1,
  );
  assert.match(event?.type === "error" ? event.error.message : "", /Language not supported/);
});

// ------------------------------------------------------------- pure helpers

test("parseServerMessage: pong and unknown types are ignored, a broken transcription is malformed", () => {
  assert.equal(parseServerMessage('{"type":"pong"}').kind, "ignore");
  assert.equal(parseServerMessage('{"type":"speech_ended","timestamp":1}').kind, "ignore");
  assert.equal(parseServerMessage('{"type":"transcription","is_final":"yes"}').kind, "malformed");
  assert.equal(parseServerMessage("<html>").kind, "malformed");
});

test("buildSocketUrl: pulse takes the agent language's primary subtag, defaulting to en", () => {
  assert.equal(socketQuery(config).get("language"), "hi");
  assert.equal(socketQuery(config).get("encoding"), "linear16");
  assert.equal(socketQuery(config).get("sample_rate"), "16000");
  assert.equal(
    socketQuery({
      provider: "smallest",
      model: "pulse",
      languageHints: [],
      keywords: [],
      endpointingMs: 300,
      vadThreshold: 0.5,
      vadPrefixPaddingMs: 300,
      noiseReduction: false,
    }).get("language"),
    "en",
  );
  // pulse-2 rejects anything but `en`, so a Hindi agent must not send `hi` to it.
  assert.equal(socketQuery({ ...config, model: "pulse-2" }).get("language"), null);
});

test("verify: a Smallest credential can be tested for transcription", () => {
  assert.equal(canVerify("stt", "smallest"), true);
});
