import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { SynthesizerConfig } from "@voxai/core";
import { bytesToBase64 } from "../audio";
import type { SynthesizerSession } from "../types";
import { z } from "zod";
import {
  FakeWebSocket,
  installFakeWebSocket,
  onlySocket,
  settle,
  take,
} from "../testing/fake-socket";
import { synthesizerFor } from "./registry";
import {
  buildConfigMessage,
  bulbulAudio,
  bulbulPace,
  parseServerMessage,
  sarvamTtsLanguage,
  splitForText,
} from "./sarvam";
import { personaVoice } from "./sarvam-voices";

/**
 * Tests for the Sarvam Bulbul streaming synthesizer.
 *
 * Frames are shaped as Sarvam's streaming TTS reference documents them (checked
 * 2026-10-14). The behaviour most worth protecting is barge-in: Sarvam has no cancel
 * message, so a cancel replaces the socket, and audio the old socket still delivers
 * must never reach the caller.
 */

const config = {
  provider: "sarvam",
  model: "bulbul:v3",
  voiceId: "Shubh",
  stream: true,
  bufferSize: 120,
  speed: 1,
  caching: true,
} satisfies SynthesizerConfig;

let restoreSocket: () => void = () => {};
/** Closed after each test, which also stops their keepalive timers. */
let opened: SynthesizerSession[] = [];

beforeEach(() => {
  restoreSocket = installFakeWebSocket();
  opened = [];
});

afterEach(async () => {
  await Promise.all(opened.map((session) => session.close()));
  restoreSocket();
});

async function openSession(params?: {
  readonly encoding?: "mulaw" | "linear16";
  readonly sampleRate?: number;
  readonly language?: string;
}) {
  const adapter = synthesizerFor("sarvam");
  assert.ok(adapter, "sarvam must be registered as a synthesizer");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "sv-key" },
    encoding: params?.encoding ?? "mulaw",
    sampleRate: params?.sampleRate ?? 8000,
    language: params?.language ?? "hi-IN",
    signal: new AbortController().signal,
  });
  if (!session.ok) throw new Error("session should open");
  opened.push(session.value);
  return { session: session.value, socket: onlySocket() };
}

function audioFrame(bytes: readonly number[], contentType = "audio/mulaw"): string {
  return JSON.stringify({
    type: "audio",
    data: { audio: bytesToBase64(new Uint8Array(bytes)), content_type: contentType },
  });
}

const finalFrame = '{"type":"event","data":{"event_type":"final"}}';

// ------------------------------------------------------------- the session

test("open: the key travels as a subprotocol, and config goes first in the call's format", async () => {
  const { socket } = await openSession();
  const url = new URL(socket.url);
  assert.equal(url.host, "api.sarvam.ai");
  assert.equal(url.pathname, "/text-to-speech/ws");
  assert.equal(url.searchParams.get("model"), "bulbul:v3");
  assert.equal(url.searchParams.get("send_completion_event"), "true");
  assert.deepEqual(socket.protocols, ["api-subscription-key.sv-key"]);
  assert.equal(socket.url.includes("sv-key"), false);

  assert.deepEqual(socket.sentJson()[0], {
    type: "config",
    data: {
      language_code: "hi-IN",
      speaker: "shubh",
      pace: 1,
      speech_sample_rate: "8000",
      output_audio_codec: "mulaw",
      min_buffer_size: 30,
      max_chunk_length: 240,
    },
  });
});

test("speak and flush: audio arrives in the call's format, and final reports the characters", async () => {
  const { session, socket } = await openSession();
  await session.speak("Namaste, ");
  await session.speak("kaise hain?");
  await session.flush();
  assert.deepEqual(socket.sentJson().slice(1), [
    { type: "text", data: { text: "Namaste, " } },
    { type: "text", data: { text: "kaise hain?" } },
    { type: "flush" },
  ]);

  socket.receive(audioFrame([0xff, 0x7e, 0x7d]));
  socket.receive(finalFrame);
  await settle();

  assert.deepEqual(await take(session.events, 2), [
    {
      type: "audio",
      chunk: {
        data: new Uint8Array([0xff, 0x7e, 0x7d]),
        encoding: "mulaw",
        sampleRate: 8000,
        timestampMs: 0,
      },
    },
    { type: "done", characterCount: 20 },
  ]);
});

test("cancel: the socket is replaced, and late audio from the old one is dropped", async () => {
  const { session, socket } = await openSession();
  const reading = take(session.events, 2);

  await session.speak("A long answer the caller interrupts.");
  socket.receive(audioFrame([1, 1]));
  await settle();

  await session.cancel();
  socket.receive(audioFrame([9, 9]));
  await settle();

  assert.equal(socket.readyState, FakeWebSocket.CLOSED, "the old socket is closed");
  assert.equal(FakeWebSocket.instances.length, 2, "a fresh socket replaces it");
  const fresh = FakeWebSocket.instances[1];
  assert.ok(fresh);
  assert.equal(fresh.sentJson()[0]?.["type"], "config", "the new socket is configured first");

  await session.speak("Sure.");
  assert.deepEqual(fresh.sentJson().at(-1), { type: "text", data: { text: "Sure." } });
  fresh.receive(audioFrame([2, 2]));
  fresh.receive(finalFrame);
  await settle();

  const events = [...(await reading), ...(await take(session.events, 1))];
  assert.deepEqual(
    events.map((event) => (event.type === "audio" ? [...event.chunk.data] : event)),
    [[1, 1], [2, 2], { type: "done", characterCount: 5 }],
  );
});

test("cancel: with nothing being said, the socket is kept", async () => {
  const { session } = await openSession();
  await session.cancel();
  await settle();
  assert.equal(FakeWebSocket.instances.length, 1);
});

test("events: an error message surfaces as an error event", async () => {
  const { session, socket } = await openSession();
  socket.receive('{"type":"error","data":{"message":"Invalid speaker","code":400}}');
  await settle();
  const [event] = await take(session.events, 1);
  assert.equal(event?.type, "error");
  assert.match(event?.type === "error" ? event.error.message : "", /Invalid speaker/);
});

test("events: Sarvam closing the socket on its own is an error, and the next speak reconnects", async () => {
  const { session, socket } = await openSession();
  socket.serverClose(1006);
  await settle();
  const [closedEvent] = await take(session.events, 1);
  assert.match(closedEvent?.type === "error" ? closedEvent.error.message : "", /closed/);

  await session.speak("Hello");
  const fresh = FakeWebSocket.instances[1];
  assert.ok(fresh, "speaking after the close opens a fresh socket");
  assert.deepEqual(
    fresh.sentJson().map((frame) => frame["type"]),
    ["config", "text"],
  );
  fresh.receive(audioFrame([4, 4]));
  fresh.receive(finalFrame);
  await settle();
  assert.deepEqual(
    (await take(session.events, 2)).map((event) =>
      event.type === "audio" ? Array.from(event.chunk.data) : event,
    ),
    [[4, 4], { type: "done", characterCount: 5 }],
  );
});

test("events: a failed reconnect is reported, and the next speak tries again", async () => {
  const { session } = await openSession();
  await session.speak("Interrupted.");
  await session.cancel();
  const refused = FakeWebSocket.instances[1];
  assert.ok(refused);
  refused.serverClose(1006);
  await settle();
  const [failure] = await take(session.events, 1);
  assert.match(failure?.type === "error" ? failure.error.message : "", /refused/);

  await session.speak("Again");
  const retry = FakeWebSocket.instances[2];
  assert.ok(retry, "the next speak opens another socket");
  assert.deepEqual(retry.sentJson().at(-1), { type: "text", data: { text: "Again" } });
  retry.receive(audioFrame([5, 5]));
  await settle();
  const [audio] = await take(session.events, 1);
  assert.deepEqual(audio?.type === "audio" ? Array.from(audio.chunk.data) : audio, [5, 5]);
});

test("speak: a line whose socket is refused is sent on a fresh one", async () => {
  // A live call's farewell was lost this way, and the call went dead without it.
  const { session, socket } = await openSession();
  socket.serverClose(1006);
  await settle();

  const speaking = session.speak("Goodbye");
  // Refused before its handshake completes.
  for (let tick = 0; tick < 20 && FakeWebSocket.instances[1] === undefined; tick += 1) {
    // eslint-disable-next-line no-await-in-loop -- waiting for the reconnect to start
    await Promise.resolve();
  }
  const refused = FakeWebSocket.instances[1];
  assert.ok(refused);
  refused.serverClose(1006);
  await speaking;

  const retry = FakeWebSocket.instances[2];
  assert.ok(retry, "a second socket is opened for the same line");
  assert.deepEqual(retry.sentJson().at(-1), { type: "text", data: { text: "Goodbye" } });
});

test("close: the stream ends with no error", async () => {
  const { session } = await openSession();
  await session.close();
  assert.deepEqual(await take(session.events, 1), []);
});

test("events: MP3 audio is refused with one error rather than played as noise", async () => {
  const { session, socket } = await openSession();
  socket.receive(audioFrame([0x49, 0x44, 0x33], "audio/mp3"));
  socket.receive(audioFrame([0x49, 0x44, 0x33], "audio/mp3"));
  socket.receive(finalFrame);
  await settle();
  const events = await take(session.events, 2);
  assert.deepEqual(
    events.map((event) => event.type),
    ["error", "done"],
  );
  assert.match(events[0]?.type === "error" ? events[0].error.message : "", /audio\/mp3/);
});

test("open: an unsupported rate is requested at 24kHz linear16 and converted back", async () => {
  const { session, socket } = await openSession({ encoding: "linear16", sampleRate: 11025 });
  const { data } = z
    .object({ data: z.object({ speech_sample_rate: z.string(), output_audio_codec: z.string() }) })
    .parse(socket.sentJson()[0]);
  assert.deepEqual([data.speech_sample_rate, data.output_audio_codec], ["24000", "linear16"]);
  socket.receive(audioFrame([...new Uint8Array(4800)], "audio/pcm"));
  await settle();
  const [event] = await take(session.events, 1);
  assert.equal(event?.type === "audio" ? event.chunk.sampleRate : 0, 11025);
  assert.equal(event?.type === "audio" ? event.chunk.data.length : 0, 2206, "about 100ms");
});

test("events: a linear16 sample split across chunks is rejoined on an untouched leg", async () => {
  const { session, socket } = await openSession({ encoding: "linear16", sampleRate: 16000 });
  // Two samples of 1000, split mid-sample.
  for (const part of [[0xe8, 0x03, 0xe8], [0x03]]) socket.receive(audioFrame(part, "audio/pcm"));
  await settle();
  assert.deepEqual(
    (await take(session.events, 2)).map((event) =>
      event.type === "audio" ? Array.from(event.chunk.data) : event,
    ),
    [
      [0xe8, 0x03],
      [0xe8, 0x03],
    ],
  );
});

test("open: a missing key fails before any socket opens", async () => {
  const result = await synthesizerFor("sarvam")?.open({
    config,
    credentials: {},
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(result?.ok === false ? result.error.code : "", "credential_missing");
  assert.equal(FakeWebSocket.instances.length, 0);
});

// ------------------------------------------------------------- pure helpers

test("sarvamTtsLanguage: any region maps to India, and an unsupported language to en-IN", () => {
  assert.equal(sarvamTtsLanguage("en-US"), "en-IN");
  assert.equal(sarvamTtsLanguage("hi"), "hi-IN");
  assert.equal(sarvamTtsLanguage("ta-IN"), "ta-IN");
  assert.equal(sarvamTtsLanguage("or-IN"), "od-IN", "Odia is `od` to Sarvam");
  assert.equal(sarvamTtsLanguage("fr-FR"), "en-IN");
  assert.equal(sarvamTtsLanguage(undefined), "en-IN");
});

test("bulbulPace: speed is clamped to the model's range", () => {
  assert.equal(bulbulPace("bulbul:v3", 2), 2);
  assert.equal(bulbulPace("bulbul:v3", 0.4), 0.5);
  assert.equal(bulbulPace("bulbul:v2", 0.4), 0.4);
  assert.equal(bulbulPace("bulbul:v4-flash", 2.5), 2);
});

test("bulbulAudio: telephony rates are asked for directly", () => {
  assert.deepEqual(bulbulAudio("mulaw", 8000), { encoding: "mulaw", sampleRate: 8000 });
  assert.deepEqual(bulbulAudio("linear16", 16000), { encoding: "linear16", sampleRate: 16000 });
  assert.deepEqual(bulbulAudio("mulaw", 48000), { encoding: "linear16", sampleRate: 24000 });
});

test("buildConfigMessage: a streamed reply starts at Sarvam's smallest buffer, inside its ranges", () => {
  const small = buildConfigMessage({
    config: { ...config, bufferSize: 20 },
    language: "en-IN",
    audio: { encoding: "linear16", sampleRate: 16000 },
  });
  assert.equal(small.data.min_buffer_size, 30);
  assert.equal(small.data.max_chunk_length, 50);
  assert.equal(small.data.output_audio_codec, "linear16");

  const large = buildConfigMessage({
    config: { ...config, bufferSize: 1000 },
    language: "en-IN",
    audio: { encoding: "linear16", sampleRate: 16000 },
  });
  assert.equal(large.data.min_buffer_size, 30);
  assert.equal(large.data.max_chunk_length, 500);

  const whole = buildConfigMessage({
    config: { ...config, stream: false },
    language: "en-IN",
    audio: { encoding: "linear16", sampleRate: 16000 },
  });
  assert.deepEqual([whole.data.min_buffer_size, whole.data.max_chunk_length], [200, 500]);
});

test("splitForText: long text is cut under Sarvam's 2500-character limit at a space", () => {
  const text = `${"shabd ".repeat(600)}ant`;
  const pieces = splitForText(text);
  assert.ok(pieces.length > 1);
  for (const piece of pieces) assert.ok(piece.length <= 2500);
  assert.equal(pieces.join(""), text);
});

test("parseServerMessage: an unmodelled type is ignored, a broken audio frame is malformed", () => {
  assert.equal(parseServerMessage('{"type":"pong"}').kind, "ignore");
  assert.equal(parseServerMessage('{"type":"audio","data":{}}').kind, "malformed");
  assert.equal(parseServerMessage("not json").kind, "malformed");
});

// ------------------------------------------------------------------ voices

test("listVoices: a fixed list, since Sarvam has no voices endpoint", async () => {
  const result = await synthesizerFor("sarvam")?.listVoices({ credentials: {} });
  const voices = result?.ok === true ? result.value : [];
  const ids = new Set(voices.map((voice) => voice.id));
  assert.ok(ids.has("shubh") && ids.has("anushka") && ids.has("simran_en_customer"));
  assert.equal(ids.size, voices.length, "no id is listed twice");
});

test("personaVoice: a v4-flash id names its speaker, language and style", () => {
  assert.deepEqual(personaVoice("simran_en_customer"), {
    id: "simran_en_customer",
    name: "Simran (English, customer), Bulbul v4 Flash",
    languages: ["en-IN"],
  });
  assert.deepEqual(personaVoice("shubh_enhi_ads").languages, ["en-IN", "hi-IN"]);
});
