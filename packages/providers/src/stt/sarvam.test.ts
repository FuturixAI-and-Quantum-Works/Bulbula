import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { TranscriberConfig } from "@voxai/core";
import { z } from "zod";
import { base64ToBytes } from "../audio";
import { installFakeWebSocket, onlySocket, replay, settle, take } from "../testing/fake-socket";
import { transcriberFor } from "./registry";
import {
  buildSocketUrl,
  closeError,
  parseServerMessage,
  saarasAudio,
  sarvamSttLanguage,
  sarvamTranscriptEvents,
} from "./sarvam";

/**
 * Tests for the Sarvam Saaras realtime transcriber.
 *
 * Messages are shaped as Sarvam's realtime WebSocket reference documents them (checked
 * 2026-10-14). The behaviours most worth protecting: telephony audio goes through in
 * its own format, a turn ends only after its final transcript, and a beta-denied close
 * reads as an access problem rather than a generic failure.
 */

const config = {
  provider: "sarvam",
  model: "saaras:v3-realtime",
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
  const adapter = transcriberFor("sarvam");
  assert.ok(adapter, "sarvam must be registered as a transcriber");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "sv-key" },
    encoding,
    sampleRate,
    signal: new AbortController().signal,
  });
  if (!session.ok) throw new Error("session should open");
  return { session: session.value, socket: onlySocket() };
}

const audioInputSchema = z.object({ event: z.literal("audio_input"), audio: z.string() });

// ------------------------------------------------------------- the session

test("open: the key is a subprotocol, and Twilio's mu-law is declared as-is", async () => {
  const { socket } = await openSession();
  const url = new URL(socket.url);
  assert.equal(url.host, "api.sarvam.ai");
  assert.equal(url.pathname, "/speech-to-text-realtime/ws");
  assert.deepEqual(socket.protocols, ["api-subscription-key.sv-key"]);
  assert.equal(socket.url.includes("sv-key"), false);
  assert.equal(url.searchParams.get("encoding"), "mulaw");
  assert.equal(url.searchParams.get("sample_rate"), "8000");
  assert.equal(url.searchParams.get("language_code"), "hi-IN");
  assert.equal(url.searchParams.get("model"), "saaras:v3-realtime");
  assert.equal(url.searchParams.get("endpointing"), "vad");
  assert.equal(url.searchParams.get("silence_duration_ms"), "300");
});

test("write: audio goes as base64 audio_input in the call's format, untouched", async () => {
  const { session, socket } = await openSession();
  const frame = new Uint8Array([0xff, 0x7f, 0x00, 0x80]);
  await session.write({ data: frame, encoding: "mulaw", sampleRate: 8000, timestampMs: 0 });
  const sent = audioInputSchema.parse(socket.sentJson()[0]);
  assert.deepEqual([...base64ToBytes(sent.audio)], [0xff, 0x7f, 0x00, 0x80]);
});

test("write: a 24kHz leg is resampled to 16kHz linear16, which Saaras accepts", async () => {
  const { session, socket } = await openSession("linear16", 24000);
  assert.equal(new URL(socket.url).searchParams.get("sample_rate"), "16000");
  await session.write({
    data: new Uint8Array(4800),
    encoding: "linear16",
    sampleRate: 24000,
    timestampMs: 0,
  });
  const sent = audioInputSchema.parse(socket.sentJson()[0]);
  assert.equal(base64ToBytes(sent.audio).length, 3200, "100ms of 16kHz linear16");
});

test("finish: sends end, so Sarvam finalises the open utterance", async () => {
  const { session, socket } = await openSession();
  await session.finish();
  assert.deepEqual(socket.sentJson(), [{ event: "end" }]);
});

test("events: onset, partial, final, then turn end, stamped on the written-audio clock", async () => {
  const { session, socket } = await openSession();
  // 400ms of 8kHz mu-law, starting 1000ms into the call.
  await session.write({
    data: new Uint8Array(3200),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 1000,
  });

  socket.receive('{"event":"session.begin","request_id":"r1","config":{}}');
  socket.receive('{"event":"vad.speech_start","utterance_idx":0,"confidence":"0.9"}');
  socket.receive('{"event":"transcript.partial","utterance_idx":0,"text":"mera order"}');
  // Speech ends before the transcript is final: the turn must wait for it.
  socket.receive('{"event":"vad.speech_end","utterance_idx":0,"confidence":"0.9"}');
  socket.receive(
    '{"event":"transcript.final","utterance_idx":0,"text":"mera order kahan hai","start_s":"0.2","end_s":"1.4"}',
  );
  socket.receive('{"event":"pong"}');
  socket.close();
  await settle();

  assert.deepEqual(await take(session.events, 10), [
    { type: "speech_started", timestampMs: 1400 },
    { type: "partial", text: "mera order", timestampMs: 1400 },
    { type: "final", text: "mera order kahan hai", timestampMs: 1400, audioDurationMs: 1200 },
    { type: "turn_end", timestampMs: 1400 },
  ]);
});

test("events: a speech end after the final ends the turn at once", async () => {
  const events = await take(
    sarvamTranscriptEvents({
      frames: replay([
        '{"event":"transcript.final","utterance_idx":3,"text":"haan","language":"hi-IN","language_confidence":"0.95"}',
        '{"event":"vad.speech_end","utterance_idx":3}',
      ]),
      nowMs: () => 50,
      closeStatus: () => undefined,
    }),
    5,
  );
  assert.deepEqual(events, [
    { type: "final", text: "haan", timestampMs: 50, audioDurationMs: 0, language: "hi-IN" },
    { type: "turn_end", timestampMs: 50 },
  ]);
});

test("events: an error message surfaces as an error event", async () => {
  const [event] = await take(
    sarvamTranscriptEvents({
      frames: replay([
        '{"event":"error","code":"invalid_config","is_fatal":false,"message":"bad threshold"}',
      ]),
      nowMs: () => 0,
      closeStatus: () => undefined,
    }),
    1,
  );
  assert.match(event?.type === "error" ? event.error.message : "", /bad threshold/);
});

test("events: a beta-denied close becomes a clear access error", async () => {
  const { session, socket } = await openSession();
  socket.serverClose(4000, "beta access denied");
  await settle();
  const [event] = await take(session.events, 1);
  assert.equal(event?.type, "error");
  assert.match(
    event?.type === "error" ? event.error.message : "",
    /does not have access to realtime transcription/,
  );
});

test("open: a missing key fails before any socket opens", async () => {
  const result = await transcriberFor("sarvam")?.open({
    config,
    credentials: {},
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(result?.ok === false ? result.error.code : "", "credential_missing");
});

// ------------------------------------------------------------- pure helpers

test("sarvamSttLanguage: Indian locales, `auto` when unset or unknown", () => {
  assert.equal(sarvamSttLanguage(undefined), "auto");
  assert.equal(sarvamSttLanguage("en-US"), "en-IN");
  assert.equal(sarvamSttLanguage("hi"), "hi-IN");
  assert.equal(sarvamSttLanguage("or-IN"), "or-IN");
  assert.equal(sarvamSttLanguage("kok"), "kok-IN");
  assert.equal(sarvamSttLanguage("fr-FR"), "auto");
});

test("saarasAudio: only 8 and 16kHz pass through", () => {
  assert.deepEqual(saarasAudio("mulaw", 8000), { encoding: "mulaw", sampleRate: 8000 });
  assert.deepEqual(saarasAudio("linear16", 16000), { encoding: "linear16", sampleRate: 16000 });
  assert.deepEqual(saarasAudio("mulaw", 24000), { encoding: "linear16", sampleRate: 16000 });
});

test("buildSocketUrl: no language means Saaras detects it", () => {
  const { language: _unused, ...withoutLanguage } = config;
  const url = new URL(
    buildSocketUrl({ config: withoutLanguage, audio: { encoding: "linear16", sampleRate: 16000 } }),
  );
  assert.equal(url.searchParams.get("language_code"), "auto");
  assert.equal(url.searchParams.get("return_timestamps"), "true");
});

test("closeError: each documented close code says what to do, a normal close says nothing", () => {
  assert.match(closeError({ code: 4000, reason: "invalid model" })?.message ?? "", /invalid model/);
  assert.equal(closeError({ code: 1003, reason: "" })?.code, "credential_missing");
  assert.equal(closeError({ code: 1011, reason: "" })?.retryable, true);
  assert.equal(closeError({ code: 1000, reason: "" }), undefined);
});

test("parseServerMessage: an unmodelled event is ignored, a broken final is malformed", () => {
  assert.equal(parseServerMessage('{"event":"config.updated","applied":[]}').kind, "ignore");
  assert.equal(parseServerMessage('{"event":"transcript.final","text":"x"}').kind, "malformed");
  assert.equal(parseServerMessage("not json").kind, "malformed");
});
