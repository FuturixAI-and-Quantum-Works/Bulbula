import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { TranscriberConfig } from "@voxai/core";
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
import { assemblyEvents, buildSocketUrl, createFrameBatcher, parseServerMessage } from "./assembly";

/**
 * Tests for the AssemblyAI Universal-Streaming adapter.
 *
 * The frames are shaped as AssemblyAI's v3 streaming reference documents them
 * (checked 2026-10-13). The behaviours most worth protecting are the ones a smoke
 * test with a real key would not obviously show: 20ms telephony frames must be
 * batched or the session is refused, the permanent key must never reach the socket
 * URL, and a turn must be reported final exactly once.
 */

const config = {
  provider: "assembly",
  model: "universal-streaming-english",
  language: "en-US",
  languageHints: [],
  keywords: [],
  endpointingMs: 300,
  vadThreshold: 0.5,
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

/** Opens a session over a fake socket, with the token exchange stubbed. */
async function openSession(encoding: "mulaw" | "linear16" = "mulaw") {
  const fetchStub = stubFetch({ token: "temp-token-1", expires_in_seconds: 60 });
  restoreFetch = fetchStub.restore;
  const adapter = transcriberFor("assembly");
  assert.ok(adapter, "assembly must be registered");
  const session = await adapter.open({
    config,
    credentials: { apiKey: "sk-permanent" },
    encoding,
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(session.ok, true, "session should open");
  if (!session.ok) throw new Error("unreachable");
  return { session: session.value, socket: onlySocket(), requests: fetchStub.requests };
}

/** A Turn frame as AssemblyAI sends it. */
function turnFrame(params: {
  readonly order: number;
  readonly endOfTurn: boolean;
  readonly transcript: string;
  readonly words: readonly { text: string; start: number; end: number; final: boolean }[];
  readonly formatted?: boolean;
  readonly confidence?: number;
}): string {
  return JSON.stringify({
    type: "Turn",
    turn_order: params.order,
    turn_is_formatted: params.formatted ?? false,
    end_of_turn: params.endOfTurn,
    transcript: params.transcript,
    end_of_turn_confidence: params.confidence ?? 0.1,
    words: params.words.map((word) => ({
      text: word.text,
      start: word.start,
      end: word.end,
      confidence: 0.9,
      word_is_final: word.final,
    })),
  });
}

// ------------------------------------------------------------- the session

test("open: trades the key for a temporary token and keeps the key out of the URL", async () => {
  const { socket, requests } = await openSession();

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.method, "GET");
  assert.equal(new URL(requests[0]?.url ?? "").pathname, "/v3/token");
  // Raw key, no `Bearer`: AssemblyAI answers 401 to a bearer token.
  assert.equal(requests[0]?.headers.get("authorization"), "sk-permanent");

  const url = new URL(socket.url);
  assert.equal(url.host, "streaming.assemblyai.com");
  assert.equal(url.pathname, "/v3/ws");
  assert.equal(url.searchParams.get("token"), "temp-token-1");
  assert.equal(socket.url.includes("sk-permanent"), false);
});

test("open: Twilio's 8kHz mu-law is declared as pcm_mulaw, with no transcoding", async () => {
  const { socket } = await openSession("mulaw");
  const query = new URL(socket.url).searchParams;
  assert.equal(query.get("encoding"), "pcm_mulaw");
  assert.equal(query.get("sample_rate"), "8000");
  assert.equal(query.get("speech_model"), "universal-streaming-english");
});

test("open: a missing key fails before any network call", async () => {
  const adapter = transcriberFor("assembly");
  const result = await adapter?.open({
    config,
    credentials: {},
    encoding: "mulaw",
    sampleRate: 8000,
    signal: new AbortController().signal,
  });
  assert.equal(result?.ok, false);
  assert.equal(result?.ok === false ? result.error.code : "", "credential_missing");
});

test("write: 20ms telephony frames are batched to 100ms before sending", async () => {
  // AssemblyAI refuses frames under 50ms, and Twilio sends 20ms ones. Forwarding
  // them one by one fails the session.
  const { session, socket } = await openSession("mulaw");
  const twentyMs = new Uint8Array(160).fill(0x7f);

  for (let frame = 0; frame < 4; frame += 1) {
    await session.write({ data: twentyMs, encoding: "mulaw", sampleRate: 8000, timestampMs: 0 });
  }
  assert.equal(socket.sentBinary().length, 0, "nothing sent before 100ms has accumulated");

  await session.write({ data: twentyMs, encoding: "mulaw", sampleRate: 8000, timestampMs: 0 });
  assert.deepEqual(
    socket.sentBinary().map((frame) => frame.length),
    [800],
  );
});

test("finish: the remainder is padded to 50ms and followed by Terminate", async () => {
  const { session, socket } = await openSession("mulaw");
  await session.write({
    data: new Uint8Array(160).fill(0x10),
    encoding: "mulaw",
    sampleRate: 8000,
    timestampMs: 0,
  });
  await session.finish();

  const [tail] = socket.sentBinary();
  assert.equal(tail?.length, 400, "padded to 50ms of 8kHz mu-law");
  assert.equal(tail?.[0], 0x10, "the real audio comes first");
  assert.equal(tail?.[399], 0xff, "padding is mu-law silence");
  assert.deepEqual(socket.sentJson(), [{ type: "Terminate" }]);
});

test("events: a recorded turn becomes onset, partial, one final, and a scored turn end", async () => {
  const { session, socket } = await openSession();

  socket.receive('{"type":"Begin","id":"sess-1","expires_at":1760000000}');
  socket.receive(
    turnFrame({
      order: 0,
      endOfTurn: false,
      transcript: "my order",
      words: [
        { text: "my", start: 400, end: 560, final: true },
        { text: "order", start: 600, end: 880, final: true },
        { text: "num", start: 900, end: 1000, final: false },
      ],
    }),
  );
  socket.receive(
    turnFrame({
      order: 0,
      endOfTurn: true,
      transcript: "my order number",
      confidence: 0.82,
      words: [
        { text: "my", start: 400, end: 560, final: true },
        { text: "order", start: 600, end: 880, final: true },
        { text: "number", start: 900, end: 1240, final: true },
      ],
    }),
  );
  // A formatted repeat of the same turn, which must not be reported again.
  socket.receive(
    turnFrame({
      order: 0,
      endOfTurn: true,
      formatted: true,
      transcript: "My order number.",
      words: [{ text: "My", start: 400, end: 1240, final: true }],
    }),
  );
  socket.receive('{"type":"Heartbeat","total_audio_received_ms":1300}');
  socket.receive('{"type":"Termination","audio_duration_seconds":1.3}');
  socket.close();
  await settle();

  const events = await take(session.events, 10);
  assert.deepEqual(events, [
    { type: "speech_started", timestampMs: 400 },
    // Partial text includes the not-yet-final word, which `transcript` omits.
    { type: "partial", text: "my order num", timestampMs: 1000 },
    {
      type: "final",
      text: "my order number",
      timestampMs: 1240,
      audioDurationMs: 840,
      confidence: 0.9,
    },
    { type: "turn_end", timestampMs: 1240, confidence: 0.82 },
  ]);
});

test("events: a SpeechStarted frame is the onset, and is not repeated by the first Turn", async () => {
  const frames = replay([
    '{"type":"SpeechStarted","timestamp":320,"confidence":0.7}',
    turnFrame({
      order: 3,
      endOfTurn: false,
      transcript: "",
      words: [{ text: "hi", start: 350, end: 500, final: false }],
    }),
  ]);
  const events = await take(assemblyEvents(frames), 5);
  assert.deepEqual(
    events.map((event) => event.type),
    ["speech_started", "partial"],
  );
});

test("events: an error frame surfaces as an error event", async () => {
  const [event] = await take(assemblyEvents(replay(['{"error":"Invalid sample rate"}'])), 1);
  assert.equal(event?.type, "error");
  assert.match(event?.type === "error" ? event.error.message : "", /Invalid sample rate/);
});

// ------------------------------------------------------------- pure helpers

test("parseServerMessage: an unmodelled type is ignored, a broken Turn is malformed", () => {
  assert.equal(parseServerMessage('{"type":"SpeakerRevision","revisions":[]}').kind, "ignore");
  assert.equal(parseServerMessage('{"type":"Turn","turn_order":1}').kind, "malformed");
  assert.equal(parseServerMessage("not json").kind, "malformed");
});

test("buildSocketUrl: keyterms go as one JSON array, and turn knobs only when set", () => {
  const bare = new URL(
    buildSocketUrl({ config, encoding: "linear16", sampleRate: 16000, token: "t" }),
  ).searchParams;
  assert.equal(bare.get("encoding"), "pcm_s16le");
  assert.equal(bare.get("min_turn_silence"), "300");
  assert.equal(bare.get("keyterms_prompt"), null);
  assert.equal(bare.get("end_of_turn_confidence_threshold"), null);

  const tuned = new URL(
    buildSocketUrl({
      config: {
        ...config,
        keywords: ["Acme, Inc", "AC-42"],
        endOfTurnThreshold: 0.7,
        endOfTurnTimeoutMs: 2000,
      },
      encoding: "mulaw",
      sampleRate: 8000,
      token: "t",
    }),
  ).searchParams;
  assert.equal(tuned.get("keyterms_prompt"), '["Acme, Inc","AC-42"]');
  assert.equal(tuned.get("end_of_turn_confidence_threshold"), "0.7");
  assert.equal(tuned.get("max_turn_silence"), "2000");
});

test("createFrameBatcher: linear16 batches by bytes per sample, and drain empties", () => {
  const batcher = createFrameBatcher("linear16", 8000);
  // 100ms of 8kHz linear16 is 1600 bytes.
  assert.deepEqual(
    batcher.push(new Uint8Array(1700)).map((frame) => frame.length),
    [1600],
  );
  assert.equal(batcher.drain()?.length, 800, "a 100-byte remainder padded to 50ms");
  assert.equal(batcher.drain(), undefined);
});

test("verify: an AssemblyAI credential can be tested", () => {
  assert.equal(canVerify("stt", "assembly"), true);
});
