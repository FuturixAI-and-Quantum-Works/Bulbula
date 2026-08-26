import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { SynthesizerConfig } from "@voxai/core";
import {
  buildInitializeMessage,
  buildSocketUrl,
  chunkLengthSchedule,
  mapVoices,
  parseFrame,
} from "./elevenlabs";
import { bytesToBase64 } from "../audio";

/**
 * Tests for the ElevenLabs frame handling.
 *
 * The behaviour most worth protecting is the ordering inside `parseFrame`: the last
 * audio-bearing frame of an utterance can carry both `audio` and `isFinal`, so a
 * classifier that checks `isFinal` first silently drops the final word of every
 * single utterance. That is inaudible in a smoke test and obvious on a phone call.
 */

const baseConfig = {
  provider: "elevenlabs",
  model: "eleven_turbo_v2_5",
  voiceId: "voice-abc",
  stream: true,
  bufferSize: 220,
  speed: 1,
  caching: true,
} satisfies SynthesizerConfig;

// ------------------------------------------------------------ frame parsing

test("parseFrame: an audio frame decodes its base64 payload", () => {
  const audio = bytesToBase64(new Uint8Array([0xff, 0x7f, 0x00, 0x80]));
  const parsed = parseFrame(JSON.stringify({ audio, isFinal: null }));
  assert.equal(parsed.kind, "audio");
  assert.deepEqual(
    parsed.kind === "audio" ? [...parsed.data] : [],
    [0xff, 0x7f, 0x00, 0x80],
  );
});

test("parseFrame: a frame carrying BOTH audio and isFinal keeps its audio", () => {
  // The bug this guards. ElevenLabs can set isFinal on the last audio-bearing
  // frame; classifying on isFinal first clips the final word of every utterance.
  const audio = bytesToBase64(new Uint8Array([1, 2, 3]));
  const parsed = parseFrame(JSON.stringify({ audio, isFinal: true }));
  assert.equal(parsed.kind, "audio");
  assert.deepEqual(parsed.kind === "audio" ? [...parsed.data] : [], [1, 2, 3]);
});

test("parseFrame: the final frame has no audio and ends the utterance", () => {
  assert.equal(parseFrame('{"isFinal":true}').kind, "final");
  // ElevenLabs sends audio: null on that frame rather than omitting the key.
  assert.equal(parseFrame('{"audio":null,"isFinal":true}').kind, "final");
});

test("parseFrame: an empty audio string is not treated as audio", () => {
  // Forwarding a zero-length chunk to the telephony leg is a wasted write, and on
  // some providers a protocol error.
  assert.equal(parseFrame('{"audio":""}').kind, "ignore");
});

test("parseFrame: an alignment-only frame is ignored", () => {
  const parsed = parseFrame(
    '{"audio":null,"normalizedAlignment":{"chars":["H"],"charStartTimesMs":[0],"charDurationsMs":[3]}}',
  );
  assert.equal(parsed.kind, "ignore");
});

test("parseFrame: an error frame is an error even when it also says isFinal", () => {
  // Classifying this as a normal end-of-utterance reports success on a turn that
  // produced silence.
  const parsed = parseFrame('{"error":"voice_not_found","message":"Voice does not exist","isFinal":true}');
  assert.equal(parsed.kind, "error");
  assert.equal(parsed.kind === "error" ? parsed.message : "", "Voice does not exist");
});

test("parseFrame: an error with no message falls back to the error code", () => {
  const parsed = parseFrame('{"error":"quota_exceeded"}');
  assert.equal(parsed.kind === "error" ? parsed.message : "", "quota_exceeded");
});

test("parseFrame: unparseable JSON is malformed rather than a throw", () => {
  assert.equal(parseFrame("<html>502</html>").kind, "malformed");
});

test("parseFrame: a frame failing the schema is malformed", () => {
  // `audio` as a number is the shape a broken proxy produces.
  assert.equal(parseFrame('{"audio":12345}').kind, "malformed");
});

// ------------------------------------------------------- chunk length schedule

test("chunkLengthSchedule: the first entry sets time-to-first-audio", () => {
  // The first entry is how many characters must accumulate before any audio is
  // generated, so it is the one that determines perceived latency.
  const schedule = chunkLengthSchedule(120);
  assert.equal(schedule[0], 120);
});

test("chunkLengthSchedule: entries widen, so later chunks intone better", () => {
  const schedule = chunkLengthSchedule(100);
  assert.deepEqual([...schedule], [100, 140, 200, 240]);
});

test("chunkLengthSchedule: entries stay inside ElevenLabs' 50-500 window", () => {
  // Our bufferSize allows 20-1000, and a value outside 50-500 is rejected by the
  // provider rather than clamped — which would fail every call on a config the UI
  // happily accepts.
  const low = chunkLengthSchedule(20);
  assert.equal(low[0], 50);
  for (const entry of chunkLengthSchedule(1000)) {
    assert.ok(entry >= 50 && entry <= 500, `${entry} outside 50-500`);
  }
});

// -------------------------------------------------------- initialize message

const initSchema = z.object({
  text: z.string(),
  voice_settings: z
    .object({
      stability: z.number().optional(),
      similarity_boost: z.number().optional(),
      style: z.number().optional(),
      speed: z.number().optional(),
    })
    .optional(),
  generation_config: z.object({ chunk_length_schedule: z.array(z.number()) }).optional(),
  xi_api_key: z.string().optional(),
});

function initOf(config: SynthesizerConfig): z.infer<typeof initSchema> {
  return initSchema.parse(buildInitializeMessage({ config }));
}

test("buildInitializeMessage: text is a single space, which ElevenLabs requires", () => {
  assert.equal(initOf(baseConfig).text, " ");
});

test("buildInitializeMessage: unset voice knobs are omitted, not defaulted", () => {
  // ElevenLabs' per-voice defaults are tuned for that voice; substituting a global
  // default makes every voice sound slightly wrong.
  const settings = initOf(baseConfig).voice_settings;
  assert.equal(settings?.stability, undefined);
  assert.equal(settings?.similarity_boost, undefined);
  assert.equal(settings?.style, undefined);
});

test("buildInitializeMessage: the tuning fields map onto ElevenLabs' names", () => {
  const settings = initOf({
    ...baseConfig,
    stability: 0.4,
    similarityBoost: 0.8,
    styleExaggeration: 0.3,
  }).voice_settings;
  assert.equal(settings?.stability, 0.4);
  assert.equal(settings?.similarity_boost, 0.8);
  // Ours is styleExaggeration; theirs is style.
  assert.equal(settings?.style, 0.3);
});

test("buildInitializeMessage: a natural speed of 1 is not sent at all", () => {
  assert.equal(initOf(baseConfig).voice_settings?.speed, undefined);
});

test("buildInitializeMessage: speed is clamped into the range ElevenLabs accepts", () => {
  // Our config allows 0.5-2; ElevenLabs rejects anything outside 0.7-1.2. A speed
  // the user picked in the UI must not fail the call.
  assert.equal(initOf({ ...baseConfig, speed: 0.5 }).voice_settings?.speed, 0.7);
  assert.equal(initOf({ ...baseConfig, speed: 2 }).voice_settings?.speed, 1.2);
  assert.equal(initOf({ ...baseConfig, speed: 1.1 }).voice_settings?.speed, 1.1);
});

test("buildInitializeMessage: bufferSize drives the chunk schedule", () => {
  const schedule = initOf({ ...baseConfig, bufferSize: 150 }).generation_config
    ?.chunk_length_schedule;
  assert.equal(schedule?.[0], 150);
});

test("buildInitializeMessage: streaming off asks for one whole utterance", () => {
  // With stream off the engine wants the full utterance, so the schedule goes to
  // its ceiling to buy prosody instead of early audio.
  const schedule = initOf({ ...baseConfig, stream: false }).generation_config
    ?.chunk_length_schedule;
  assert.deepEqual(schedule, [500]);
});

test("buildInitializeMessage: the key is included only when given", () => {
  assert.equal(initOf(baseConfig).xi_api_key, undefined);
  const withKey = initSchema.parse(
    buildInitializeMessage({ config: baseConfig, apiKey: "sk-test" }),
  );
  assert.equal(withKey.xi_api_key, "sk-test");
});

// ------------------------------------------------------------- socket url

test("buildSocketUrl: Twilio's mu-law maps to ulaw_8000", () => {
  // The one output format that needs no transcoding for a Twilio call.
  const url = new URL(
    buildSocketUrl({ config: baseConfig, encoding: "mulaw", sampleRate: 8000, apiKey: "k" }),
  );
  assert.equal(url.searchParams.get("output_format"), "ulaw_8000");
});

test("buildSocketUrl: Plivo's 8kHz linear16 maps to pcm_8000", () => {
  const url = new URL(
    buildSocketUrl({ config: baseConfig, encoding: "linear16", sampleRate: 8000, apiKey: "k" }),
  );
  assert.equal(url.searchParams.get("output_format"), "pcm_8000");
});

test("buildSocketUrl: a browser call's 16kHz maps to pcm_16000", () => {
  const url = new URL(
    buildSocketUrl({ config: baseConfig, encoding: "linear16", sampleRate: 16000, apiKey: "k" }),
  );
  assert.equal(url.searchParams.get("output_format"), "pcm_16000");
});

test("buildSocketUrl: auto_mode is off, so bufferSize is what decides chunking", () => {
  const url = new URL(
    buildSocketUrl({ config: baseConfig, encoding: "mulaw", sampleRate: 8000, apiKey: "k" }),
  );
  assert.equal(url.searchParams.get("auto_mode"), "false");
});

test("buildSocketUrl: the voice id is in the path and percent-encoded", () => {
  const url = new URL(
    buildSocketUrl({
      config: { ...baseConfig, voiceId: "voice/with slash" },
      encoding: "mulaw",
      sampleRate: 8000,
      apiKey: "k",
    }),
  );
  assert.equal(url.pathname, "/v1/text-to-speech/voice%2Fwith%20slash/stream-input");
});

test("buildSocketUrl: the model reaches the query", () => {
  const url = new URL(
    buildSocketUrl({
      config: { ...baseConfig, model: "eleven_flash_v2_5" },
      encoding: "mulaw",
      sampleRate: 8000,
      apiKey: "k",
    }),
  );
  assert.equal(url.searchParams.get("model_id"), "eleven_flash_v2_5");
});

// ------------------------------------------------------------------ voices

test("mapVoices: reads id, name, preview, gender, and languages", () => {
  const voices = mapVoices({
    voices: [
      {
        voice_id: "v1",
        name: "Rachel",
        preview_url: "https://example.com/rachel.mp3",
        labels: { gender: "female", accent: "american" },
        verified_languages: [
          { language: "en", locale: "en-US" },
          { language: "de", locale: null },
        ],
      },
    ],
  });

  assert.equal(voices.length, 1);
  assert.equal(voices[0]?.id, "v1");
  assert.equal(voices[0]?.name, "Rachel");
  assert.equal(voices[0]?.previewUrl, "https://example.com/rachel.mp3");
  assert.equal(voices[0]?.gender, "female");
  // The locale is preferred over the bare language, since a voice trained on one
  // region sounds wrong reading another's. A voice with no locale falls back.
  assert.deepEqual(voices[0]?.languages, ["en-US", "de"]);
});

test("mapVoices: an unrecognised gender label is omitted rather than guessed", () => {
  const voices = mapVoices({
    voices: [{ voice_id: "v1", name: "X", labels: { gender: "robot" } }],
  });
  assert.equal(voices[0] !== undefined && "gender" in voices[0], false);
});

test("mapVoices: non-binary maps onto neutral", () => {
  const voices = mapVoices({
    voices: [{ voice_id: "v1", name: "X", labels: { gender: "non-binary" } }],
  });
  assert.equal(voices[0]?.gender, "neutral");
});

test("mapVoices: a voice with no metadata still yields an id and a name", () => {
  // The picker has to render every voice, including a freshly cloned one that has
  // no labels or preview yet.
  const voices = mapVoices({ voices: [{ voice_id: "v9", name: "Clone" }] });
  assert.deepEqual(voices[0], { id: "v9", name: "Clone" });
});
