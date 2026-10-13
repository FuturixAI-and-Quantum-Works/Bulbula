import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { TranscriberConfig } from "@voxai/core";
import { base64ToBytes } from "../audio";
import {
  installFakeWebSocket,
  onlySocket,
  replay,
  settle,
  stubFetch,
  take,
} from "../testing/fake-socket";
import { canVerify } from "../verify";
import { transcriberFor } from "./registry";
import { parseServerMessage, scribeAudio, scribeEvents } from "./elevenlabs";

/**
 * Tests for the ElevenLabs Scribe realtime adapter.
 *
 * Frames are shaped as ElevenLabs' realtime speech-to-text reference documents them
 * (checked 2026-10-13). What matters most: audio goes in as base64 JSON naming its
 * rate, the permanent key never reaches the URL, and a commit becomes exactly one
 * final followed by a turn end.
 */

const config = {
  provider: "elevenlabs",
  model: "scribe_v2_realtime",
  language: "en-US",
  languageHints: [],
  keywords: ["Acme", "AC-42"],
  endpointingMs: 400,
  vadThreshold: 0.6,
  vadPrefixPaddingMs: 300,
  noiseReduction: false,
} satisfies TranscriberConfig;

let restoreSocket: () => void = () => {};
let restoreFetch: () => void = () => {};

beforeEach(() => {
  restoreSocket = installFakeWebSocket();
});

afterEach(() => {
  restoreSocket();
  restoreFetch();
});

async function openSession(encoding: "mulaw" | "linear16", sampleRate: number) {
  const fetchStub = stubFetch({ token: "sutkn_123" });
  restoreFetch = fetchStub.restore;
  const adapter = transcriberFor("elevenlabs");
  assert.ok(adapter, "elevenlabs must be registered as a transcriber");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "xi-permanent" },
    encoding,
    sampleRate,
    signal: new AbortController().signal,
  });
  assert.equal(session.ok, true, "session should open");
  if (!session.ok) throw new Error("unreachable");
  return { session: session.value, socket: onlySocket(), requests: fetchStub.requests };
}

test("open: trades the key for a single-use token and keeps the key out of the URL", async () => {
  const { socket, requests } = await openSession("mulaw", 8000);

  assert.equal(requests[0]?.method, "POST");
  assert.equal(new URL(requests[0]?.url ?? "").pathname, "/v1/single-use-token/realtime_scribe");
  assert.equal(requests[0]?.headers.get("xi-api-key"), "xi-permanent");

  const url = new URL(socket.url);
  assert.equal(url.pathname, "/v1/speech-to-text/realtime");
  assert.equal(url.searchParams.get("token"), "sutkn_123");
  assert.equal(socket.url.includes("xi-permanent"), false);
});

test("open: declares Twilio's mu-law, Scribe's VAD, and the agent's tuning", async () => {
  const { socket } = await openSession("mulaw", 8000);
  const query = new URL(socket.url).searchParams;
  assert.equal(query.get("model_id"), "scribe_v2_realtime");
  assert.equal(query.get("audio_format"), "ulaw_8000");
  assert.equal(query.get("commit_strategy"), "vad");
  assert.equal(query.get("vad_silence_threshold_secs"), "0.4");
  assert.equal(query.get("vad_threshold"), "0.6");
  // ISO 639-1, not the full BCP 47 tag.
  assert.equal(query.get("language_code"), "en");
  assert.deepEqual(query.getAll("keyterms"), ["Acme", "AC-42"]);
});

test("write: audio goes as base64 JSON with its rate; finish sends an empty commit", async () => {
  const { session, socket } = await openSession("mulaw", 8000);
  const audio = new Uint8Array([0x7f, 0x80, 0xff]);
  await session.write({ data: audio, encoding: "mulaw", sampleRate: 8000, timestampMs: 0 });
  await session.finish();

  const [chunk, commit] = socket.sentJson();
  assert.equal(chunk?.["message_type"], "input_audio_chunk");
  assert.equal(chunk?.["commit"], false);
  assert.equal(chunk?.["sample_rate"], 8000);
  const encoded = chunk?.["audio_base_64"];
  assert.deepEqual(
    [...base64ToBytes(String(encoded))],
    [0x7f, 0x80, 0xff],
    "bytes pass through untouched",
  );

  assert.equal(commit?.["commit"], true);
  assert.equal(commit?.["audio_base_64"], "");
  assert.equal(socket.sentBinary().length, 0, "Scribe takes no binary frames");
});

test("events: a recorded turn becomes onset, partials, one final, and a turn end", async () => {
  const { session, socket } = await openSession("mulaw", 8000);
  // 500ms of audio written before the first partial arrives.
  await session.write({
    data: new Uint8Array(4000),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 0,
  });

  socket.receive('{"message_type":"session_started","session_id":"s1","config":{}}');
  socket.receive('{"message_type":"partial_transcript","text":"I need"}');
  socket.receive('{"message_type":"partial_transcript","text":"I need help"}');
  socket.receive('{"message_type":"committed_transcript","text":" I need help. "}');
  socket.receive(
    '{"message_type":"committed_transcript_with_timestamps","text":"I need help.","language_code":"en","words":[]}',
  );
  socket.close();
  await settle();

  const events = await take(session.events, 10);
  assert.deepEqual(events, [
    { type: "speech_started", timestampMs: 500 },
    { type: "partial", text: "I need", timestampMs: 500 },
    { type: "partial", text: "I need help", timestampMs: 500 },
    { type: "final", text: "I need help.", timestampMs: 500, audioDurationMs: 0 },
    { type: "turn_end", timestampMs: 500 },
  ]);
});

test("events: an empty commit is noise and reports nothing", async () => {
  const frames = replay(['{"message_type":"committed_transcript","text":""}']);
  assert.deepEqual(
    await take(
      scribeEvents(frames, () => 0),
      5,
    ),
    [],
  );
});

test("parseServerMessage: an auth error asks the user to reconnect, a quota error is a rate limit", () => {
  const auth = parseServerMessage('{"message_type":"auth_error","error":"Invalid token"}');
  assert.equal(auth.kind === "error" ? auth.code : "", "credential_missing");
  const quota = parseServerMessage('{"message_type":"quota_exceeded","error":"Out of credits"}');
  assert.equal(quota.kind === "error" ? quota.code : "", "rate_limited");
  const other = parseServerMessage('{"message_type":"transcriber_error","error":"boom"}');
  assert.equal(other.kind === "error" ? other.code : "", "provider_error");
});

test("parseServerMessage: warnings and unknown frames are ignored, bad JSON is malformed", () => {
  assert.equal(parseServerMessage('{"message_type":"warning","warning":"slow"}').kind, "ignore");
  assert.equal(parseServerMessage('{"message_type":"something_new"}').kind, "ignore");
  assert.equal(parseServerMessage("<html>").kind, "malformed");
});

test("scribeAudio: every telephony leg passes through; an odd rate becomes 16kHz PCM", () => {
  assert.equal(scribeAudio("mulaw", 8000).format, "ulaw_8000");
  assert.equal(scribeAudio("linear16", 8000).format, "pcm_8000");
  assert.equal(scribeAudio("linear16", 16000).format, "pcm_16000");
  assert.deepEqual(scribeAudio("linear16", 11025), {
    format: "pcm_16000",
    encoding: "linear16",
    sampleRate: 16000,
  });
});

test("verify: an ElevenLabs credential can be tested for transcription", () => {
  assert.equal(canVerify("stt", "elevenlabs"), true);
});
