import assert from "node:assert/strict";
import { test } from "node:test";
import type { TranscriberConfig } from "@voxai/core";
import {
  buildFluxUrl,
  buildListenUrl,
  classifyListenResult,
  isFluxModel,
  parseFluxFrame,
  parseListenFrame,
  usesKeyterm,
  type FluxFrame,
  type ListenFrame,
} from "./deepgram";

/**
 * Tests for the Deepgram frame parsing.
 *
 * The payloads are the frames Deepgram actually sends, taken from its AsyncAPI
 * spec. The behaviour most worth protecting is the `is_final` / `speech_final`
 * distinction: collapsing those two into one boolean is what makes an agent
 * interrupt callers mid-sentence, and it is invisible in a smoke test because the
 * transcripts themselves look right.
 */

function expectListen(payload: string): ListenFrame {
  const parsed = parseListenFrame(payload);
  assert.equal(parsed.kind, "frame", `expected a frame, got ${parsed.kind}`);
  // SAFETY: the assertion above established the variant; TypeScript cannot narrow
  // through `assert.equal`.
  return (parsed as { readonly frame: ListenFrame }).frame;
}

function expectFlux(payload: string): FluxFrame {
  const parsed = parseFluxFrame(payload);
  assert.equal(parsed.kind, "frame", `expected a frame, got ${parsed.kind}`);
  // SAFETY: as above.
  return (parsed as { readonly frame: FluxFrame }).frame;
}

/** One alternative inside a Results frame, as Deepgram serialises it. */
type ResultsAlternative = {
  transcript: string;
  confidence: number;
  languages?: readonly string[];
};

/** Builds a Results frame, so each test states only the flags it is about. */
function resultsFrame(params: {
  readonly transcript: string;
  readonly isFinal?: boolean;
  readonly speechFinal?: boolean;
  readonly confidence?: number;
  readonly languages?: readonly string[];
}): string {
  const alternative: ResultsAlternative = {
    transcript: params.transcript,
    confidence: params.confidence ?? 0.95,
  };
  // Assigned rather than spread, so a monolingual frame genuinely lacks the key
  // the way Deepgram's own frames do.
  if (params.languages !== undefined) alternative.languages = params.languages;

  return JSON.stringify({
    type: "Results",
    channel_index: [0],
    duration: 1.5,
    start: 2,
    is_final: params.isFinal ?? false,
    speech_final: params.speechFinal ?? false,
    channel: { alternatives: [alternative] },
    metadata: { request_id: "req-1", model_info: { name: "nova-3" } },
  });
}

// ------------------------------------------- the is_final / speech_final axes

test("classify: an interim hypothesis is partial and does not end the turn", () => {
  const frame = expectListen(resultsFrame({ transcript: "my order number" }));
  assert.equal(frame.type, "Results");
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  assert.equal(classified?.stability, "partial");
  assert.equal(classified?.endsTurn, false);
});

test("classify: is_final settles the text but does NOT end the turn", () => {
  // The case that matters. Deepgram emits several is_final frames inside one
  // sentence; treating each as a turn boundary makes the agent cut the caller off
  // while they are still speaking.
  const frame = expectListen(
    resultsFrame({ transcript: "my order number is", isFinal: true, speechFinal: false }),
  );
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  assert.equal(classified?.stability, "final");
  assert.equal(classified?.endsTurn, false);
});

test("classify: speech_final ends the turn", () => {
  const frame = expectListen(
    resultsFrame({ transcript: "A-1-2-3", isFinal: true, speechFinal: true }),
  );
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  assert.equal(classified?.stability, "final");
  assert.equal(classified?.endsTurn, true);
});

test("classify: speech_final without is_final still ends the turn", () => {
  // The two flags are independent axes, so this combination is legal and must not
  // be read as "not finished".
  const frame = expectListen(
    resultsFrame({ transcript: "hello", isFinal: false, speechFinal: true }),
  );
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  assert.equal(classified?.stability, "partial");
  assert.equal(classified?.endsTurn, true);
});

test("classify: an empty transcript is dropped, not reported as speech", () => {
  // Deepgram emits these throughout silence. Forwarding one makes the engine think
  // the caller spoke and start a turn on nothing.
  const frame = expectListen(resultsFrame({ transcript: "", isFinal: true }));
  assert.equal(frame.type === "Results" ? classifyListenResult(frame) : "x", undefined);
});

test("classify: timings and confidence come through for usage accounting", () => {
  const frame = expectListen(
    resultsFrame({ transcript: "yes", isFinal: true, confidence: 0.87 }),
  );
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  assert.equal(classified?.confidence, 0.87);
  assert.equal(classified?.durationSec, 1.5);
  assert.equal(classified?.startSec, 2);
});

test("classify: the detected language is read from the multi-language field", () => {
  const frame = expectListen(
    resultsFrame({ transcript: "haan theek hai", isFinal: true, languages: ["hi", "en"] }),
  );
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  // Ordered by how much of the segment each covers, so the first is the dominant one.
  assert.equal(classified?.language, "hi");
});

test("classify: language is absent, not undefined, on a monolingual stream", () => {
  const frame = expectListen(resultsFrame({ transcript: "yes", isFinal: true }));
  const classified = frame.type === "Results" ? classifyListenResult(frame) : undefined;
  assert.equal(classified !== undefined && "language" in classified, false);
});

// ------------------------------------------------------- other listen frames

test("parseListenFrame: SpeechStarted carries the onset timestamp", () => {
  const frame = expectListen('{"type":"SpeechStarted","channel":[0],"timestamp":3.25}');
  assert.equal(frame.type, "SpeechStarted");
  assert.equal(frame.type === "SpeechStarted" ? frame.timestamp : 0, 3.25);
});

test("parseListenFrame: UtteranceEnd carries the last word's end", () => {
  const frame = expectListen('{"type":"UtteranceEnd","channel":[0],"last_word_end":7.5}');
  assert.equal(frame.type === "UtteranceEnd" ? frame.last_word_end : 0, 7.5);
});

test("parseListenFrame: Metadata carries the billable duration", () => {
  const frame = expectListen(
    '{"type":"Metadata","request_id":"req-1","sha256":"x","created":"t","duration":42.5,"channels":1}',
  );
  assert.equal(frame.type === "Metadata" ? frame.duration : 0, 42.5);
});

test("parseListenFrame: an unmodelled frame type is ignored, not fatal", () => {
  // Deepgram adds message types. Failing a live call on a new one is worse than
  // skipping it.
  assert.equal(parseListenFrame('{"type":"SomeNewFrame","data":1}').kind, "ignore");
});

test("parseListenFrame: a modelled type with the wrong shape is malformed", () => {
  // The other half of that rule: a Results frame missing `channel` is a real
  // contract break and has to surface.
  assert.equal(parseListenFrame('{"type":"Results","duration":1,"start":0}').kind, "malformed");
});

test("parseListenFrame: unparseable JSON is malformed rather than a throw", () => {
  assert.equal(parseListenFrame("not json").kind, "malformed");
});

// -------------------------------------------------------------- flux frames

test("parseFluxFrame: every documented turn event is recognised", () => {
  for (const event of [
    "Update",
    "StartOfTurn",
    "EagerEndOfTurn",
    "TurnResumed",
    "EndOfTurn",
  ]) {
    const frame = expectFlux(
      JSON.stringify({
        type: "TurnInfo",
        request_id: "req-1",
        sequence_id: 3,
        event,
        turn_index: 0,
        audio_window_start: 0,
        audio_window_end: 1.2,
        transcript: "hello",
        words: [],
        end_of_turn_confidence: 0.9,
      }),
    );
    assert.equal(frame.type === "TurnInfo" ? frame.event : "", event);
  }
});

test("parseFluxFrame: EndOfTurn carries the provider's own turn confidence", () => {
  // The signal Flux exists for: it replaces the engine's fixed silence timer with
  // a score for whether the sentence sounded finished.
  const frame = expectFlux(
    '{"type":"TurnInfo","request_id":"r","sequence_id":9,"event":"EndOfTurn","turn_index":2,"audio_window_start":4,"audio_window_end":6.5,"transcript":"that is all","words":[],"end_of_turn_confidence":0.91}',
  );
  assert.equal(frame.type === "TurnInfo" ? frame.end_of_turn_confidence : 0, 0.91);
  assert.equal(frame.type === "TurnInfo" ? frame.audio_window_end : 0, 6.5);
});

test("parseFluxFrame: an unknown turn event is malformed, since the enum is closed", () => {
  // Unlike a new frame *type*, an unrecognised turn event cannot be safely
  // ignored: turn state drives when the agent speaks.
  assert.equal(
    parseFluxFrame(
      '{"type":"TurnInfo","request_id":"r","sequence_id":1,"event":"Whatever","turn_index":0,"audio_window_start":0,"audio_window_end":1,"transcript":"","words":[]}',
    ).kind,
    "malformed",
  );
});

test("parseFluxFrame: the error frame's wire type is Error, not FatalError", () => {
  // Deepgram's schema names the type FatalError but puts "Error" on the wire.
  const frame = expectFlux(
    '{"type":"Error","sequence_id":4,"code":"INTERNAL_SERVER_ERROR","description":"boom"}',
  );
  assert.equal(frame.type, "Error");
  assert.equal(frame.type === "Error" ? frame.description : "", "boom");
});

test("parseFluxFrame: Connected is recognised", () => {
  assert.equal(expectFlux('{"type":"Connected","request_id":"r","sequence_id":0}').type, "Connected");
});

// --------------------------------------------------------- model predicates

test("isFluxModel: only the flux models use the v2 protocol", () => {
  assert.equal(isFluxModel("flux-general-en"), true);
  assert.equal(isFluxModel("flux-general-multi"), true);
  assert.equal(isFluxModel("nova-3"), false);
  assert.equal(isFluxModel("nova-2-phonecall"), false);
});

test("usesKeyterm: nova-3 and flux take keyterm, nova-2 takes keywords", () => {
  // Sending the wrong parameter is not an error — the terms are simply not
  // boosted, so it looks like a model quality problem rather than a config bug.
  assert.equal(usesKeyterm("nova-3"), true);
  assert.equal(usesKeyterm("nova-3-medical"), true);
  assert.equal(usesKeyterm("flux-general-en"), true);
  assert.equal(usesKeyterm("nova-2"), false);
  assert.equal(usesKeyterm("nova-2-phonecall"), false);
});

// ------------------------------------------------------------ url building

const baseConfig = {
  provider: "deepgram",
  model: "nova-3",
  language: "en-US",
  languageHints: [],
  keywords: [],
  endpointingMs: 200,
  vadThreshold: 0.5,
  vadPrefixPaddingMs: 300,
  noiseReduction: false,
} satisfies TranscriberConfig;

/** The query of a built Listen URL. */
function listenQuery(config: TranscriberConfig, encoding: "mulaw" | "linear16" = "mulaw") {
  return new URL(buildListenUrl({ config, encoding, sampleRate: 8000 })).searchParams;
}

test("buildListenUrl: Twilio's 8kHz mu-law is declared exactly", () => {
  // Getting this wrong produces audio that flows and transcribes as gibberish,
  // with no error anywhere.
  const query = listenQuery(baseConfig);
  assert.equal(query.get("encoding"), "mulaw");
  assert.equal(query.get("sample_rate"), "8000");
});

test("buildListenUrl: Plivo's linear16 is declared as linear16", () => {
  assert.equal(listenQuery(baseConfig, "linear16").get("encoding"), "linear16");
});

test("buildListenUrl: partials and VAD events are always on", () => {
  // Both are what make barge-in possible; without them the earliest signal that
  // the caller started talking is the end of their sentence.
  const query = listenQuery(baseConfig);
  assert.equal(query.get("interim_results"), "true");
  assert.equal(query.get("vad_events"), "true");
});

test("buildListenUrl: endpointing comes from the config", () => {
  assert.equal(listenQuery({ ...baseConfig, endpointingMs: 350 }).get("endpointing"), "350");
});

test("buildListenUrl: keyterms are repeated, not comma-joined", () => {
  // A comma inside a multi-word term would otherwise split it, and product names
  // contain commas.
  const query = listenQuery({
    ...baseConfig,
    keywords: ["Acme Corp", "order, express"],
  });
  assert.deepEqual(query.getAll("keyterm"), ["Acme Corp", "order, express"]);
  assert.deepEqual(query.getAll("keywords"), []);
});

test("buildListenUrl: a nova-2 model gets keywords instead of keyterm", () => {
  const query = listenQuery({ ...baseConfig, model: "nova-2-phonecall", keywords: ["Acme"] });
  assert.deepEqual(query.getAll("keywords"), ["Acme"]);
  assert.deepEqual(query.getAll("keyterm"), []);
});

test("buildListenUrl: language hints switch the stream to multilingual", () => {
  // Deepgram has no per-language hint list on streaming; `multi` is the only way
  // to enable code-switching.
  const query = listenQuery({ ...baseConfig, languageHints: ["hi", "en"] });
  assert.equal(query.get("language"), "multi");
});

test("buildListenUrl: an explicit language is used when there are no hints", () => {
  assert.equal(listenQuery(baseConfig).get("language"), "en-US");
});

/** The query of a built Flux URL. */
function fluxQuery(config: TranscriberConfig) {
  return new URL(buildFluxUrl({ config, encoding: "mulaw", sampleRate: 8000 })).searchParams;
}

test("buildFluxUrl: targets the v2 endpoint, since v1 does not serve Flux", () => {
  const url = buildFluxUrl({
    config: { ...baseConfig, model: "flux-general-en" },
    encoding: "mulaw",
    sampleRate: 8000,
  });
  assert.equal(new URL(url).pathname, "/v2/listen");
});

test("buildFluxUrl: Flux takes Twilio's mu-law directly, with no transcoding", () => {
  const query = fluxQuery({ ...baseConfig, model: "flux-general-en" });
  assert.equal(query.get("encoding"), "mulaw");
  assert.equal(query.get("sample_rate"), "8000");
});

test("buildFluxUrl: the end-of-turn knobs are sent only when configured", () => {
  const bare = fluxQuery({ ...baseConfig, model: "flux-general-en" });
  assert.equal(bare.get("eot_threshold"), null);
  assert.equal(bare.get("eot_timeout_ms"), null);

  const tuned = fluxQuery({
    ...baseConfig,
    model: "flux-general-en",
    endOfTurnThreshold: 0.8,
    endOfTurnTimeoutMs: 3000,
  });
  assert.equal(tuned.get("eot_threshold"), "0.8");
  assert.equal(tuned.get("eot_timeout_ms"), "3000");
});

test("buildFluxUrl: language hints reach the multi model only", () => {
  // The English-only model rejects them outright.
  const multi = fluxQuery({
    ...baseConfig,
    model: "flux-general-multi",
    languageHints: ["hi", "en"],
  });
  assert.deepEqual(multi.getAll("language_hint"), ["hi", "en"]);

  const english = fluxQuery({
    ...baseConfig,
    model: "flux-general-en",
    languageHints: ["hi", "en"],
  });
  assert.deepEqual(english.getAll("language_hint"), []);
});
