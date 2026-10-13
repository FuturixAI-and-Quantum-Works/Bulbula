import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { TranscriberConfig } from "@voxai/core";
import { base64ToBytes } from "../audio";
import {
  FakeWebSocket,
  installFakeWebSocket,
  onlySocket,
  replay,
  settle,
  take,
} from "../testing/fake-socket";
import { canVerify } from "../verify";
import { transcriberFor } from "./registry";
import { buildSessionUpdate, openAiAudio, openAiEvents, parseServerEvent } from "./openai";

/**
 * Tests for the OpenAI realtime transcription adapter.
 *
 * Events are shaped as the Realtime API reference documents them (checked
 * 2026-10-13). What matters most: the session declares a format that matches the
 * bytes sent, server VAD is on (or the session never produces a transcript), and
 * transcripts are matched to turns by `item_id` because they can arrive out of order.
 */

const config = {
  provider: "openai",
  model: "gpt-4o-transcribe",
  language: "en-US",
  languageHints: [],
  keywords: [],
  endpointingMs: 500,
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

async function openSession(
  encoding: "mulaw" | "linear16",
  sampleRate: number,
  model = config.model,
) {
  const adapter = transcriberFor("openai");
  assert.ok(adapter, "openai must be registered as a transcriber");
  return adapter.open({
    config: { ...config, model },
    credentials: { apiKey: "sk-openai" },
    encoding,
    sampleRate,
    signal: new AbortController().signal,
  });
}

test("open: connects as a transcription session with the key as a subprotocol", async () => {
  const result = await openSession("mulaw", 8000);
  assert.equal(result.ok, true);
  const socket = onlySocket();

  const url = new URL(socket.url);
  assert.equal(url.host, "api.openai.com");
  assert.equal(url.pathname, "/v1/realtime");
  assert.equal(url.searchParams.get("intent"), "transcription");
  assert.deepEqual(socket.protocols, ["realtime", "openai-insecure-api-key.sk-openai"]);
  assert.equal(socket.url.includes("sk-openai"), false, "never in the URL");
});

test("open: the first frame configures mu-law, server VAD, and the model", async () => {
  await openSession("mulaw", 8000);
  const [update] = onlySocket().sentJson();
  assert.deepEqual(update, {
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcmu" },
          transcription: { model: "gpt-4o-transcribe", language: "en" },
          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 500,
          },
          noise_reduction: null,
        },
      },
    },
  });
});

test("open: a model that refuses server VAD is rejected before connecting", async () => {
  // It would open, accept audio, and never produce a transcript.
  const result = await openSession("mulaw", 8000, "gpt-realtime-whisper");
  assert.equal(result.ok, false);
  assert.equal(result.ok === false ? result.error.code : "", "invalid_input");
  assert.equal(FakeWebSocket.instances.length, 0);
});

test("write: Twilio's mu-law is appended untouched", async () => {
  const result = await openSession("mulaw", 8000);
  if (!result.ok) throw new Error("session should open");
  await result.value.write({
    data: new Uint8Array([1, 2, 3]),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 0,
  });
  const append = onlySocket().sentJson()[1];
  assert.equal(append?.["type"], "input_audio_buffer.append");
  assert.deepEqual([...base64ToBytes(String(append?.["audio"]))], [1, 2, 3]);
});

test("write: Plivo's 8kHz linear16 is re-encoded to mu-law to match the session", async () => {
  // Sending PCM into a session declared as G.711 transcribes as noise, silently.
  const result = await openSession("linear16", 8000);
  if (!result.ok) throw new Error("session should open");
  await result.value.write({
    data: new Uint8Array(320),
    encoding: "linear16",
    sampleRate: 8000,
    timestampMs: 0,
  });
  const append = onlySocket().sentJson()[1];
  const bytes = base64ToBytes(String(append?.["audio"]));
  assert.equal(bytes.length, 160, "one byte per sample after mu-law encoding");
  assert.equal(bytes[0], 0xff, "linear silence is mu-law 0xFF");
});

test("openAiAudio: a 16kHz browser leg is resampled to 24kHz PCM", () => {
  assert.deepEqual(openAiAudio(16000), {
    format: { type: "audio/pcm", rate: 24000 },
    encoding: "linear16",
    sampleRate: 24000,
  });
});

test("buildSessionUpdate: keywords become a prompt, hints drop the fixed language", () => {
  const update = buildSessionUpdate(
    { ...config, keywords: ["Acme", "AC-42"], languageHints: ["hi"], noiseReduction: true },
    openAiAudio(8000),
  );
  assert.deepEqual(update.session.audio.input.transcription, {
    model: "gpt-4o-transcribe",
    prompt: "Terms that may appear: Acme, AC-42.",
  });
  assert.deepEqual(update.session.audio.input.noise_reduction, { type: "far_field" });
});

test("events: a recorded turn becomes onset, partials, one final, and a turn end", async () => {
  const result = await openSession("mulaw", 8000);
  if (!result.ok) throw new Error("session should open");
  const socket = onlySocket();

  socket.receive('{"type":"session.created","event_id":"e0","session":{}}');
  socket.receive(
    '{"type":"input_audio_buffer.speech_started","event_id":"e1","audio_start_ms":1200,"item_id":"item_1"}',
  );
  socket.receive(
    '{"type":"input_audio_buffer.speech_stopped","event_id":"e2","audio_end_ms":2600,"item_id":"item_1"}',
  );
  socket.receive(
    '{"type":"input_audio_buffer.committed","event_id":"e3","previous_item_id":null,"item_id":"item_1"}',
  );
  socket.receive(
    '{"type":"conversation.item.input_audio_transcription.delta","event_id":"e4","item_id":"item_1","content_index":0,"delta":"Cancel my"}',
  );
  socket.receive(
    '{"type":"conversation.item.input_audio_transcription.delta","event_id":"e5","item_id":"item_1","content_index":0,"delta":" order"}',
  );
  socket.receive(
    '{"type":"conversation.item.input_audio_transcription.completed","event_id":"e6","item_id":"item_1","content_index":0,"transcript":"Cancel my order."}',
  );
  socket.close();
  await settle();

  assert.deepEqual(await take(result.value.events, 10), [
    { type: "speech_started", timestampMs: 1200 },
    { type: "partial", text: "Cancel my", timestampMs: 2600 },
    { type: "partial", text: "Cancel my order", timestampMs: 2600 },
    { type: "final", text: "Cancel my order.", timestampMs: 2600, audioDurationMs: 1400 },
    { type: "turn_end", timestampMs: 2600 },
  ]);
});

test("events: out-of-order completions are matched to their own turn", async () => {
  const frames = replay([
    '{"type":"input_audio_buffer.speech_started","audio_start_ms":0,"item_id":"a"}',
    '{"type":"input_audio_buffer.speech_stopped","audio_end_ms":1000,"item_id":"a"}',
    '{"type":"input_audio_buffer.speech_started","audio_start_ms":1500,"item_id":"b"}',
    '{"type":"input_audio_buffer.speech_stopped","audio_end_ms":2000,"item_id":"b"}',
    '{"type":"conversation.item.input_audio_transcription.completed","item_id":"b","content_index":0,"transcript":"second"}',
    '{"type":"conversation.item.input_audio_transcription.completed","item_id":"a","content_index":0,"transcript":"first"}',
  ]);
  const finals = (await take(openAiEvents(frames), 10)).filter((event) => event.type === "final");
  assert.deepEqual(finals, [
    { type: "final", text: "second", timestampMs: 2000, audioDurationMs: 500 },
    { type: "final", text: "first", timestampMs: 1000, audioDurationMs: 1000 },
  ]);
});

test("events: an invalid key is a credential error, not a call failure", async () => {
  const frames = replay([
    '{"type":"error","event_id":"e","error":{"type":"invalid_request_error","code":"invalid_api_key","message":"Incorrect API key provided"}}',
  ]);
  const [event] = await take(openAiEvents(frames), 1);
  assert.equal(event?.type === "error" ? event.error.code : "", "credential_missing");
});

test("parseServerEvent: unmodelled events are ignored, a broken delta is malformed", () => {
  assert.equal(parseServerEvent('{"type":"rate_limits.updated","rate_limits":[]}').kind, "ignore");
  assert.equal(
    parseServerEvent('{"type":"conversation.item.input_audio_transcription.delta","item_id":"a"}')
      .kind,
    "malformed",
  );
});

test("verify: an OpenAI credential can be tested for transcription", () => {
  assert.equal(canVerify("stt", "openai"), true);
});
