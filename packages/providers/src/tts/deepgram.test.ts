import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { SynthesizerConfig } from "@voxai/core";
import { installFakeWebSocket, onlySocket, settle, stubFetch, take } from "../testing/fake-socket";
import { canVerify } from "../verify";
import { auraAudio, auraModel, parseServerMessage, splitForSpeak } from "./deepgram";
import { synthesizerFor } from "./registry";

/**
 * Tests for the Deepgram Aura streaming synthesizer.
 *
 * Frames are shaped as Deepgram's Speak WebSocket reference documents them (checked
 * 2026-10-13). What matters most is barge-in: after `cancel`, audio still in flight
 * from the interrupted utterance must be dropped until Deepgram confirms with
 * `Cleared`, and audio after that must flow again.
 */

const config = {
  provider: "deepgram",
  model: "aura-2",
  voiceId: "aura-2-thalia-en",
  stream: true,
  bufferSize: 220,
  speed: 1,
  caching: true,
} satisfies SynthesizerConfig;

let restoreSocket: () => void = () => {};
let restoreFetch: () => void = () => {};

beforeEach(() => {
  restoreSocket = installFakeWebSocket();
});

afterEach(() => {
  restoreSocket();
  restoreFetch();
});

async function openSession(encoding: "mulaw" | "linear16" = "mulaw", sampleRate = 8000) {
  const adapter = synthesizerFor("deepgram");
  assert.ok(adapter, "deepgram must be registered as a synthesizer");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "dg-key" },
    encoding,
    sampleRate,
    signal: new AbortController().signal,
  });
  if (!session.ok) throw new Error("session should open");
  return { session: session.value, socket: onlySocket() };
}

test("open: asks for Twilio's mu-law directly, with the voice as the model", async () => {
  const { socket } = await openSession();
  const url = new URL(socket.url);
  assert.equal(url.host, "api.deepgram.com");
  assert.equal(url.pathname, "/v1/speak");
  assert.equal(url.searchParams.get("model"), "aura-2-thalia-en");
  assert.equal(url.searchParams.get("encoding"), "mulaw");
  assert.equal(url.searchParams.get("sample_rate"), "8000");
  // Deepgram's token scheme as a subprotocol, since a WebSocket cannot set headers.
  assert.deepEqual(socket.protocols, ["token", "dg-key"]);
  assert.equal(socket.url.includes("dg-key"), false);
});

test("speak and flush: text goes as Speak, and Flushed reports the characters", async () => {
  const { session, socket } = await openSession();
  await session.speak("Hello there.");
  await session.flush();
  assert.deepEqual(socket.sentJson(), [{ type: "Speak", text: "Hello there." }, { type: "Flush" }]);

  socket.receive(
    '{"type":"Metadata","request_id":"r","model_name":"aura-2-thalia-en","model_version":"1","model_uuid":"u"}',
  );
  socket.receive(new Uint8Array([0xff, 0x7e, 0x7d]));
  socket.receive('{"type":"Flushed","sequence_id":0}');
  socket.close();
  await settle();

  assert.deepEqual(await take(session.events, 5), [
    {
      type: "audio",
      chunk: {
        data: new Uint8Array([0xff, 0x7e, 0x7d]),
        encoding: "mulaw",
        sampleRate: 8000,
        timestampMs: 0,
      },
    },
    { type: "done", characterCount: 12 },
  ]);
});

test("cancel: in-flight audio is dropped until Cleared, then audio flows again", async () => {
  const { session, socket } = await openSession();
  await session.speak("A long answer the caller interrupts.");
  await session.cancel();
  assert.deepEqual(socket.sentJson().at(-1), { type: "Clear" });

  socket.receive(new Uint8Array([1, 1, 1])); // the interrupted utterance, still arriving
  socket.receive('{"type":"Cleared","sequence_id":1}');
  await session.speak("Sure.");
  socket.receive(new Uint8Array([2, 2]));
  socket.receive('{"type":"Flushed","sequence_id":2}');
  socket.close();
  await settle();

  const events = await take(session.events, 5);
  assert.deepEqual(
    events.map((event) => (event.type === "audio" ? [...event.chunk.data] : event)),
    [[2, 2], { type: "done", characterCount: 5 }],
  );
});

test("events: a Warning surfaces as an error", async () => {
  const { session, socket } = await openSession();
  socket.receive('{"type":"Warning","description":"Rate limit exceeded","code":"RATE_LIMIT"}');
  socket.close();
  await settle();
  const [event] = await take(session.events, 1);
  assert.match(event?.type === "error" ? event.error.message : "", /Rate limit exceeded/);
});

test("open: an unsupported rate is requested at 24kHz and converted back", async () => {
  const { session, socket } = await openSession("linear16", 11025);
  assert.equal(new URL(socket.url).searchParams.get("sample_rate"), "24000");
  socket.receive(new Uint8Array(4800)); // 100ms at 24kHz linear16
  socket.close();
  await settle();
  const [event] = await take(session.events, 1);
  assert.equal(event?.type === "audio" ? event.chunk.sampleRate : 0, 11025);
  assert.equal(
    event?.type === "audio" ? event.chunk.data.length : 0,
    2206,
    "about 100ms at 11.025kHz",
  );
});

test("auraAudio: every telephony leg is served without transcoding", () => {
  assert.deepEqual(auraAudio("mulaw", 8000), { encoding: "mulaw", sampleRate: 8000 });
  assert.deepEqual(auraAudio("linear16", 8000), { encoding: "linear16", sampleRate: 8000 });
  assert.deepEqual(auraAudio("linear16", 16000), { encoding: "linear16", sampleRate: 16000 });
});

test("auraModel: a canonical voice is used as-is, a bare name joins the model", () => {
  assert.equal(auraModel(config), "aura-2-thalia-en");
  assert.equal(auraModel({ ...config, voiceId: "zeus-en" }), "aura-2-zeus-en");
});

test("splitForSpeak: long text is cut under Deepgram's 2000-character limit at a space", () => {
  const pieces = splitForSpeak(`${"word ".repeat(500)}end`);
  assert.ok(pieces.length > 1);
  for (const piece of pieces) assert.ok(piece.length <= 2000);
  assert.equal(pieces.join(""), `${"word ".repeat(500)}end`);
});

test("parseServerMessage: an unmodelled message is ignored, a broken Flushed is malformed", () => {
  assert.equal(parseServerMessage('{"type":"SomethingNew"}').kind, "ignore");
  assert.equal(parseServerMessage('{"type":"Flushed","sequence_id":"x"}').kind, "malformed");
});

test("listVoices: maps Deepgram's TTS models to voices keyed by canonical name", async () => {
  const fetchStub = stubFetch({
    stt: [],
    tts: [
      {
        name: "thalia",
        canonical_name: "aura-2-thalia-en",
        architecture: "aura-2",
        languages: ["en", "en-US"],
        version: "2025-04-07.0",
        uuid: "u1",
        metadata: {
          accent: "American",
          sample: "https://static.deepgram.com/thalia.wav",
          tags: ["feminine", "clear"],
        },
      },
      { canonical_name: "aura-asteria-en", metadata: { tags: ["masculine"] } },
    ],
  });
  restoreFetch = fetchStub.restore;

  const result = await synthesizerFor("deepgram")?.listVoices({
    credentials: { apiKey: "dg-key" },
  });
  assert.equal(fetchStub.requests[0]?.headers.get("authorization"), "Token dg-key");
  assert.deepEqual(result?.ok ? result.value : [], [
    {
      id: "aura-2-thalia-en",
      name: "Thalia",
      languages: ["en", "en-US"],
      gender: "female",
      previewUrl: "https://static.deepgram.com/thalia.wav",
    },
    { id: "aura-asteria-en", name: "aura-asteria-en", gender: "male" },
  ]);
});

test("verify: a Deepgram credential can be tested for synthesis", () => {
  assert.equal(canVerify("tts", "deepgram"), true);
});
