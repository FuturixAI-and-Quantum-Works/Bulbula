import type { TurnLatency } from "@voxai/core";

/**
 * Per-turn latency measurement.
 *
 * ## The mistake this module exists to prevent
 *
 * `TurnLatency.totalMs` is documented as "speech end to the caller hearing the first
 * word... **and not the sum of the three above: the stages overlap**, since synthesis
 * starts while the model is still generating."
 *
 * Summing them is the obvious implementation and it is wrong in a way that never shows
 * up as a bug report. It inflates every number, so an agent that responds in 700ms
 * reports 1100ms, and the tuning decisions made from that dashboard are made against
 * fiction. Worse, the error grows with how *well* the pipeline streams: the more
 * synthesis overlaps generation, the more a sum over-counts. The pipeline gets faster
 * and the metric gets worse.
 *
 * So each stage is derived from recorded instants, and `totalMs` is measured
 * independently from the two that actually bound the caller's experience.
 *
 * ## Why marks, not stopwatches
 *
 * A stopwatch per stage would need starting and stopping at six points threaded through
 * the conversation loop, and a barge-in abandons the turn between any two of them. Marks
 * are idempotent and order-independent: the loop records what happened when, and the
 * arithmetic happens once at the end from whatever was recorded. An incomplete turn
 * yields a partial record rather than a corrupted one.
 *
 * ## Why the clock is injected
 *
 * The instants come from the caller, so a test asserts the arithmetic exactly rather
 * than sleeping and hoping. The session passes `Date.now()`.
 */

/**
 * The instants that bound the four stages.
 *
 * Every field optional because a turn can end at any point: the caller interrupts before
 * the first token, a provider fails mid-generation, the call drops. A partial record is
 * the honest output, and `turnLatency` reports only the stages it can actually compute.
 */
export type LatencyMarks = {
  /**
   * When the caller stopped speaking.
   *
   * The origin for everything else, and deliberately *not* when we noticed. It is the
   * event timestamp from the transcriber, so the endpointing wait is inside
   * `transcriberMs` where it belongs — that is the whole point of the stage, since a
   * slow transcriber and an over-long `endpointingMs` are diagnosed the same way.
   */
  readonly speechEndedAtMs?: number;
  /** When the final transcript arrived and the turn's text was known. */
  readonly transcriptAtMs?: number;
  /** When the request went to the model. */
  readonly llmRequestedAtMs?: number;
  /** When the model's first token came back. */
  readonly firstTokenAtMs?: number;
  /** When the first synthesised audio byte arrived from the TTS provider. */
  readonly firstAudioAtMs?: number;
  /**
   * When the first audio byte was written to the telephony socket.
   *
   * Distinct from `firstAudioAtMs`, and the one that decides `totalMs`. The gap is
   * usually sub-millisecond, but not when the agent is held by
   * `interruptionBackoffMs` — there the caller waits and the provider did not, and
   * charging that wait to synthesis would send someone off to tune the wrong knob.
   */
  readonly firstAudioSentAtMs?: number;
};

export function noMarks(): LatencyMarks {
  return {};
}

/**
 * Records one instant.
 *
 * Last write wins, which matters on the two marks that can legitimately happen twice:
 * a turn re-generated after a tool call produces a second `llmRequestedAtMs`, and the
 * latency worth reporting is the one the caller actually waited through.
 */
export function mark(
  marks: LatencyMarks,
  which: keyof LatencyMarks,
  atMs: number,
): LatencyMarks {
  return { ...marks, [which]: atMs };
}

/**
 * A stage duration, or undefined when either end was never recorded.
 *
 * Clamped at zero. Provider event timestamps and our own clock are not the same clock,
 * and a negative duration in the database is worse than a zero: it fails
 * `turnLatencySchema`'s `min(0)` on write, which would lose the whole turn record over
 * a millisecond of clock skew.
 */
function elapsed(from: number | undefined, to: number | undefined): number | undefined {
  if (from === undefined || to === undefined) return undefined;
  return Math.max(0, Math.round(to - from));
}

/**
 * A `TurnLatency` under construction.
 *
 * Named so the fields can be assigned one at a time, which is the only way to leave a
 * property genuinely absent under `exactOptionalPropertyTypes`. Same pattern as
 * `appError`'s draft in `@voxai/core`.
 */
type LatencyDraft = { -readonly [Key in keyof TurnLatency]?: TurnLatency[Key] };

/**
 * The latency record for one turn, or null when nothing measurable happened.
 *
 * Partial by design: `turnLatencySchema` requires all four fields, so a caller writing a
 * turn checks completeness before persisting. An interrupted turn has a real
 * `transcriberMs` and no `totalMs`, and reporting the first while admitting the second is
 * more useful than discarding both.
 */
export type PartialTurnLatency = LatencyDraft;

/**
 * Computes the four stages from the marks.
 *
 * The three component stages are each measured end to end over their own interval, and
 * `totalMs` is measured over the interval the caller actually experienced. They are not
 * related by addition and must not be.
 */
export function turnLatency(marks: LatencyMarks): PartialTurnLatency {
  const draft: LatencyDraft = {};

  // Speech end to final transcript, endpointing wait included.
  const transcriberMs = elapsed(marks.speechEndedAtMs, marks.transcriptAtMs);
  if (transcriberMs !== undefined) draft.transcriberMs = transcriberMs;

  // Request sent to first token back. Not from the transcript, because the gap between
  // having the text and sending the request is ours — prompt assembly, history
  // trimming — and charging it to the model would hide our own slowness.
  const llmMs = elapsed(marks.llmRequestedAtMs, marks.firstTokenAtMs);
  if (llmMs !== undefined) draft.llmMs = llmMs;

  // First token to first audio byte. This is the interval that overlaps generation: the
  // model is still producing tokens throughout it, which is exactly why the total is not
  // a sum.
  const synthesizerMs = elapsed(marks.firstTokenAtMs, marks.firstAudioAtMs);
  if (synthesizerMs !== undefined) draft.synthesizerMs = synthesizerMs;

  // Speech end to audio on the wire. Measured over the whole span rather than assembled
  // from the parts, so it stays correct however much the stages overlap.
  const totalMs = elapsed(marks.speechEndedAtMs, marks.firstAudioSentAtMs);
  if (totalMs !== undefined) draft.totalMs = totalMs;

  return draft;
}

/**
 * Narrows a partial record to a complete one, or null.
 *
 * `transcriptTurnSchema` takes `latency` as optional but validates all four fields when
 * present, so this is the gate before a write: a turn with three of four stages is
 * persisted without latency rather than rejected outright.
 */
export function completeTurnLatency(partial: PartialTurnLatency): TurnLatency | null {
  const { transcriberMs, llmMs, synthesizerMs, totalMs } = partial;
  if (
    transcriberMs === undefined ||
    llmMs === undefined ||
    synthesizerMs === undefined ||
    totalMs === undefined
  ) {
    return null;
  }
  return { transcriberMs, llmMs, synthesizerMs, totalMs };
}

/** The two aggregate response times the call record carries. */
export type ResponseTimePercentiles = {
  readonly medianMs: number;
  readonly p95Ms: number;
};

/**
 * Median and 95th percentile of a call's response times, for the call record.
 *
 * Nearest-rank rather than interpolated. A voice call produces tens of turns, not
 * thousands, and at that sample size an interpolated p95 invents a number between two
 * real turns while nearest-rank names a turn that actually happened — which is what
 * someone reading the dashboard then goes and listens to.
 */
export function responseTimePercentiles(totals: readonly number[]): ResponseTimePercentiles {
  if (totals.length === 0) return { medianMs: 0, p95Ms: 0 };

  const sorted = [...totals].toSorted((left, right) => left - right);
  return { medianMs: percentile(sorted, 0.5), p95Ms: percentile(sorted, 0.95) };
}

/** Nearest-rank percentile over an already-sorted list. */
function percentile(sorted: readonly number[], fraction: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  // SAFETY: `sorted` is non-empty (checked by the caller) and `index` is clamped to its
  // last element, so this read is in range. `noUncheckedIndexedAccess` cannot see that,
  // and `?? 0` would silently report a zero-latency turn on a real bug.
  return sorted[Math.max(0, index)] as number;
}
