import assert from "node:assert/strict";
import { test } from "node:test";
import {
  completeTurnLatency,
  mark,
  noMarks,
  responseTimePercentiles,
  turnLatency,
  type LatencyMarks,
} from "./latency.js";

/**
 * A realistic turn where synthesis overlaps generation.
 *
 * The numbers are the shape a healthy pipeline produces: the model streams for a while,
 * and synthesis of the first clause finishes long before generation does.
 */
const overlappingTurn: LatencyMarks = {
  speechEndedAtMs: 10_000,
  // 200ms endpointing wait plus 60ms of transcription.
  transcriptAtMs: 10_260,
  llmRequestedAtMs: 10_270,
  // 240ms to first token.
  firstTokenAtMs: 10_510,
  // 180ms from first token to first audio byte, while the model is still generating.
  firstAudioAtMs: 10_690,
  firstAudioSentAtMs: 10_695,
};

test("totalMs is speech-end to first-audio, not the sum of the three stages", () => {
  const latency = turnLatency(overlappingTurn);

  assert.equal(latency.transcriberMs, 260);
  assert.equal(latency.llmMs, 240);
  assert.equal(latency.synthesizerMs, 180);

  // The measured span: 10695 - 10000.
  assert.equal(latency.totalMs, 695);

  // The bug this module exists to prevent. Summing gives 680, which is not 695 — the
  // parts do not tile the interval, because the stages overlap and there are gaps
  // between them that belong to neither.
  const sum = 260 + 240 + 180;
  assert.equal(sum, 680);
  assert.notEqual(latency.totalMs, sum);
});

test("the sum over-counts more the better the pipeline streams", () => {
  // Same turn, but synthesis starts on the very first token and finishes fast — a
  // strictly better-behaved pipeline.
  const faster = turnLatency({
    ...overlappingTurn,
    firstAudioAtMs: 10_560,
    firstAudioSentAtMs: 10_565,
  });

  assert.equal(faster.totalMs, 565);
  // The real total dropped by 130ms. A summed metric would report 260+240+50 = 550,
  // which is *below* the true 565 here — so a sum is not even reliably pessimistic. It
  // is simply unrelated to what the caller waited.
  assert.notEqual(faster.totalMs, 260 + 240 + 50);
});

test("a stage with a missing endpoint is absent rather than zero", () => {
  // The caller interrupted before the model produced a token. A zero here would read as
  // an instant reply on the dashboard.
  const latency = turnLatency({
    speechEndedAtMs: 10_000,
    transcriptAtMs: 10_260,
    llmRequestedAtMs: 10_270,
  });

  assert.equal(latency.transcriberMs, 260);
  assert.equal(latency.llmMs, undefined);
  assert.equal(latency.synthesizerMs, undefined);
  assert.equal(latency.totalMs, undefined);
  // The property is genuinely absent, not present-and-undefined, which is what
  // `exactOptionalPropertyTypes` distinguishes and what the DB write depends on.
  assert.equal("llmMs" in latency, false);
});

test("nothing recorded yields an empty record, not zeroes", () => {
  assert.deepEqual(turnLatency(noMarks()), {});
});

test("totalMs measures audio on the wire, not audio received from the provider", () => {
  // `interruptionBackoffMs` held the agent for 400ms after synthesis was ready. The
  // caller waited through it; the TTS provider did not.
  const latency = turnLatency({ ...overlappingTurn, firstAudioSentAtMs: 11_095 });

  assert.equal(latency.synthesizerMs, 180);
  assert.equal(latency.totalMs, 1_095);
  // Charging the backoff to synthesis would send someone off to shrink `bufferSize` to
  // fix a delay that a different knob caused. The 915ms the caller waited beyond
  // synthesis is invisible in the per-stage numbers, which is exactly why `totalMs` is
  // measured rather than derived.
  assert.equal((latency.totalMs ?? 0) - (latency.synthesizerMs ?? 0), 915);
});

test("marks are recorded independently and last write wins", () => {
  let marks = noMarks();
  marks = mark(marks, "speechEndedAtMs", 10_000);
  marks = mark(marks, "transcriptAtMs", 10_260);
  marks = mark(marks, "llmRequestedAtMs", 10_270);
  // A tool call sent a second request. The latency the caller experienced runs to the
  // token that actually arrived, so the later request is the one that counts.
  marks = mark(marks, "llmRequestedAtMs", 11_500);
  marks = mark(marks, "firstTokenAtMs", 11_700);

  assert.equal(turnLatency(marks).llmMs, 200);
});

test("clock skew between a provider's timestamps and ours cannot produce a negative", () => {
  // Transcriber event timestamps come from the provider's clock; ours come from
  // `Date.now()`. A negative duration fails `turnLatencySchema`'s min(0) on write, which
  // would discard the entire turn record over a millisecond of skew.
  const latency = turnLatency({
    speechEndedAtMs: 10_000,
    transcriptAtMs: 9_995,
    llmRequestedAtMs: 10_100,
    firstTokenAtMs: 10_090,
    firstAudioAtMs: 10_200,
    firstAudioSentAtMs: 10_205,
  });

  assert.equal(latency.transcriberMs, 0);
  assert.equal(latency.llmMs, 0);
  assert.equal(latency.totalMs, 205);
});

test("fractional instants are rounded, since the schema requires integers", () => {
  const latency = turnLatency({
    speechEndedAtMs: 10_000.4,
    transcriptAtMs: 10_260.9,
    firstAudioSentAtMs: 10_695.5,
  });

  assert.equal(latency.transcriberMs, 261);
  assert.equal(latency.totalMs, 695);
  assert.equal(Number.isInteger(latency.transcriberMs), true);
  assert.equal(Number.isInteger(latency.totalMs), true);
});

test("completeTurnLatency gates a partial record out of the database", () => {
  assert.equal(completeTurnLatency(turnLatency(overlappingTurn)) !== null, true);

  // Three of four stages: persisted without latency rather than rejected, so the turn's
  // text still lands.
  const partial = turnLatency({
    speechEndedAtMs: 10_000,
    transcriptAtMs: 10_260,
    llmRequestedAtMs: 10_270,
    firstTokenAtMs: 10_510,
  });
  assert.equal(completeTurnLatency(partial), null);
});

test("a complete record carries exactly the four schema fields", () => {
  const complete = completeTurnLatency(turnLatency(overlappingTurn));
  assert.notEqual(complete, null);
  assert.deepEqual(complete, {
    transcriberMs: 260,
    llmMs: 240,
    synthesizerMs: 180,
    totalMs: 695,
  });
});

test("percentiles name a turn that really happened", () => {
  const totals = [400, 500, 600, 700, 800, 900, 1_000, 1_100, 1_200, 4_000];
  const { medianMs, p95Ms } = responseTimePercentiles(totals);

  assert.equal(medianMs, 800);
  // Nearest-rank, so p95 is the slow turn itself rather than a number interpolated
  // between two turns that someone then cannot go and listen to.
  assert.equal(p95Ms, 4_000);
  assert.equal(totals.includes(p95Ms), true);
});

test("percentiles over one turn report that turn", () => {
  assert.deepEqual(responseTimePercentiles([742]), { medianMs: 742, p95Ms: 742 });
});

test("percentiles over no turns are zero rather than NaN", () => {
  // A call that ended before the agent ever answered. NaN here reaches an integer
  // column and fails the write.
  assert.deepEqual(responseTimePercentiles([]), { medianMs: 0, p95Ms: 0 });
});

test("percentiles do not mutate the caller's array", () => {
  const totals = [900, 400, 700];
  responseTimePercentiles(totals);
  assert.deepEqual(totals, [900, 400, 700]);
});
