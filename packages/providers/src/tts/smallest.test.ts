import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { SynthesizerConfig } from "@voxai/core";
import { bytesToBase64, linear16ToMulaw } from "../audio";
import {
  FakeWebSocket,
  installFakeWebSocket,
  onlySocket,
  settle,
  stubFetch,
  take,
} from "../testing/fake-socket";
import { canVerify } from "../verify";
import { synthesizerFor } from "./registry";
import { parseServerMessage, smallestSampleRate } from "./smallest";

/**
 * Tests for the Smallest Lightning synthesizer.
 *
 * Frames follow Smallest's live TTS reference (checked 2026-10-14). The behaviour most
 * worth protecting is barge-in: the server's frames carry no context id, so `cancel`
 * moves to a fresh socket, and nothing the old one still delivers may reach the caller.
 */

const config = {
  provider: "smallest",
  model: "lightning_v3.1",
  voiceId: "avery",
  stream: true,
  bufferSize: 150,
  speed: 1.2,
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
  const adapter = synthesizerFor("smallest");
  assert.ok(adapter, "smallest must be registered as a synthesizer");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "sm-key" },
    encoding,
    sampleRate,
    language: "hi-IN",
    signal: new AbortController().signal,
  });
  if (!session.ok) throw new Error("session should open");
  return { session: session.value, socket: onlySocket() };
}

/** Little-endian 16-bit PCM, as Smallest sends it, base64-encoded in a chunk frame. */
const pcm = new Uint8Array([0x00, 0x10, 0x00, 0xf0, 0x34, 0x12, 0xcc, 0xed]);
const chunkFrame = (bytes: Uint8Array) =>
  JSON.stringify({
    status: "chunk",
    session_id: "s",
    request_id: "r",
    data: { audio: bytesToBase64(bytes) },
  });
const completeFrame = '{"status":"complete","session_id":"s","request_id":"r","data":{}}';

test("open: the key is a Bearer handshake header, and the idle timeout is the maximum", async () => {
  const { socket } = await openSession();
  assert.deepEqual(socket.headers, { Authorization: "Bearer sm-key" });
  const url = new URL(socket.url);
  assert.equal(url.host, "api.smallest.ai");
  assert.equal(url.pathname, "/waves/v1/tts/live");
  assert.equal(url.searchParams.get("timeout"), "180");
  assert.equal(socket.url.includes("sm-key"), false);
});

test("speak and flush: one context per utterance, and every frame continues", async () => {
  const { session, socket } = await openSession();
  await session.speak("Namaste, ");
  await session.speak("kaise hain?");
  await session.flush();
  await session.speak("Next.");

  const frames = socket.sentJson();
  // The server closes the socket after a request that does not continue.
  for (const frame of frames) assert.equal(frame["continue"], true);

  const [first, second, close, next] = frames;
  assert.deepEqual(first, {
    text: "Namaste, ",
    voice_id: "avery",
    model: "lightning_v3.1",
    sample_rate: 8000,
    speed: 1.2,
    context_id: first?.["context_id"],
    continue: true,
    language: "hi",
  });
  assert.equal(second?.["context_id"], first?.["context_id"]);
  assert.deepEqual(close, {
    context_id: first?.["context_id"],
    context_close: true,
    continue: true,
  });
  assert.notEqual(next?.["context_id"], first?.["context_id"]);
});

test("events: PCM is transcoded to a mu-law leg, and complete reports the characters", async () => {
  const { session, socket } = await openSession("mulaw", 8000);
  await session.speak("Hello there.");
  await session.flush();
  socket.receive(chunkFrame(pcm));
  socket.receive('{"status":"word_timestamp","data":{"id":0,"word":"Hello","start":0,"end":0.3}}');
  socket.receive(completeFrame);
  await settle();

  assert.deepEqual(await take(session.events, 2), [
    {
      type: "audio",
      chunk: { data: linear16ToMulaw(pcm), encoding: "mulaw", sampleRate: 8000, timestampMs: 0 },
    },
    { type: "done", characterCount: 12 },
  ]);
});

test("events: a linear16 leg at a served rate gets the PCM untouched", async () => {
  const { session, socket } = await openSession("linear16", 16000);
  socket.receive(chunkFrame(pcm));
  socket.close();
  await settle();
  const [event] = await take(session.events, 1);
  assert.deepEqual(event?.type === "audio" ? event.chunk.data : undefined, pcm);
});

/** Two samples of 1000, split mid-sample across two chunks. */
const splitSample = [new Uint8Array([0xe8, 0x03, 0xe8]), new Uint8Array([0x03])] as const;

test("events: a sample split across chunks is rejoined before transcoding to mu-law", async () => {
  const { session, socket } = await openSession("mulaw", 8000);
  for (const part of splitSample) socket.receive(chunkFrame(part));
  await settle();
  const mulaw = linear16ToMulaw(new Uint8Array([0xe8, 0x03]));
  assert.deepEqual(
    (await take(session.events, 2)).map((event) =>
      event.type === "audio" ? event.chunk.data : event,
    ),
    [mulaw, mulaw],
  );
});

test("events: a sample split across chunks is rejoined on an untouched linear16 leg", async () => {
  const { session, socket } = await openSession("linear16", 16000);
  for (const part of splitSample) socket.receive(chunkFrame(part));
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

test("events: an error frame becomes an error event", async () => {
  const { session, socket } = await openSession();
  socket.receive(
    '{"status":"error","message":"Content blocked by filter","error_code":"CONTENT_FILTER_BLOCKED"}',
  );
  socket.close();
  await settle();
  const [event] = await take(session.events, 1);
  assert.match(event?.type === "error" ? event.error.message : "", /Content blocked by filter/);
});

test("cancel: the old socket's late audio is dropped, and the next utterance plays", async () => {
  const { session, socket: interrupted } = await openSession();
  await session.speak("A long answer the caller interrupts.");
  await session.cancel();

  assert.deepEqual(interrupted.sentJson().at(-1), {
    context_id: interrupted.sentJson()[0]?.["context_id"],
    context_close: true,
    continue: true,
  });
  assert.equal(interrupted.readyState, FakeWebSocket.CLOSED);
  // Frames the old socket had already queued, from the interrupted utterance.
  interrupted.receive(chunkFrame(new Uint8Array([1, 0, 1, 0])));
  interrupted.receive(completeFrame);

  await settle();
  const replacement = FakeWebSocket.instances[1];
  assert.ok(replacement, "cancel opens a fresh socket");
  await session.speak("Sure.");
  assert.equal(replacement.sentJson()[0]?.["text"], "Sure.");
  replacement.receive(chunkFrame(new Uint8Array([2, 0])));
  replacement.receive(completeFrame);
  await settle();

  const events = await take(session.events, 2);
  assert.deepEqual(
    events.map((event) => (event.type === "audio" ? event.chunk.data : event)),
    [linear16ToMulaw(new Uint8Array([2, 0])), { type: "done", characterCount: 5 }],
  );
});

test("speak: after the server closes the socket, the next utterance reconnects", async () => {
  const { session, socket } = await openSession();
  socket.receive(
    '{"status":"error","message":"Connection timed out after 180 seconds of inactivity"}',
  );
  socket.close();
  const [timeout] = await take(session.events, 1);
  assert.equal(timeout?.type, "error");

  await session.speak("Still there?");
  const reconnected = FakeWebSocket.instances[1];
  assert.ok(reconnected, "speak opened a new socket");
  assert.equal(reconnected.sentJson()[0]?.["text"], "Still there?");
  reconnected.receive(completeFrame);
  await settle();
  assert.deepEqual(await take(session.events, 1), [{ type: "done", characterCount: 12 }]);
});

test("close: a speak racing it, or after it, leaves no socket open", async () => {
  const { session, socket } = await openSession();
  socket.serverClose(1006);
  const racing = session.speak("Racing the hangup.");
  await session.close();
  await racing;
  await session.speak("After the hangup.");
  await settle();
  assert.deepEqual(
    FakeWebSocket.instances.map((instance) => instance.readyState),
    FakeWebSocket.instances.map(() => FakeWebSocket.CLOSED),
  );
});

test("open: no voice is refused before connecting", async () => {
  const result = await synthesizerFor("smallest")?.open({
    config: { ...config, voiceId: "" },
    credentials: { apiKey: "sm-key" },
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(result?.ok === false ? result.error.code : "", "invalid_input");
  assert.equal(FakeWebSocket.instances.length, 0);
});

test("listVoices: both pools are read with the Bearer key and merged by id", async () => {
  const fetchStub = stubFetch({
    voices: [
      {
        voiceId: "avery",
        displayName: "Avery",
        tags: { language: ["english"], accent: "american", gender: "female", emotions: [] },
      },
      { voiceId: "devansh", displayName: "Devansh", tags: {} },
    ],
  });
  restoreFetch = fetchStub.restore;

  const result = await synthesizerFor("smallest")?.listVoices({
    credentials: { apiKey: "sm-key" },
  });
  assert.deepEqual(fetchStub.requests.map((request) => new URL(request.url).pathname).toSorted(), [
    "/waves/v1/lightning-v3.1-pro/get_voices",
    "/waves/v1/lightning-v3.1/get_voices",
  ]);
  assert.equal(fetchStub.requests[0]?.headers.get("authorization"), "Bearer sm-key");
  assert.deepEqual(result?.ok ? result.value : [], [
    { id: "avery", name: "Avery", gender: "female", languages: ["english"] },
    { id: "devansh", name: "Devansh" },
  ]);
});

test("parseServerMessage: pong is ignored, a chunk without audio is malformed", () => {
  assert.equal(parseServerMessage('{"type":"pong"}').kind, "ignore");
  assert.equal(parseServerMessage('{"status":"chunk","data":{}}').kind, "malformed");
  assert.equal(parseServerMessage("not json").kind, "malformed");
});

test("smallestSampleRate: telephony rates are served directly, others at 24kHz", () => {
  assert.equal(smallestSampleRate(8000), 8000);
  assert.equal(smallestSampleRate(16000), 16000);
  assert.equal(smallestSampleRate(11025), 24000);
});

test("verify: a Smallest credential can be tested for synthesis", () => {
  assert.equal(canVerify("tts", "smallest"), true);
});
