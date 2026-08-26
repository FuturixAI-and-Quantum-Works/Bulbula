import assert from "node:assert/strict";
import { test } from "node:test";
import {
  initialEndpointingState,
  nextDeadlineMs,
  reduceEndpointing,
  soundsMidSentence,
  type EndpointingConfig,
  type EndpointingEvent,
  type EndpointingState,
} from "./endpointing.js";

/** The schema defaults, so these exercise what a real agent runs. */
const defaults: EndpointingConfig = {
  endpointingMs: 200,
  incrementalDelayMs: 300,
};

/** One finished turn, as the session would see it. */
type FinishedTurn = {
  text: string;
  reason: string | null;
  atMs: number;
};

/** What replaying a sequence of events produced. */
type Replay = {
  state: EndpointingState;
  turns: readonly FinishedTurn[];
};

/**
 * Replays events, arming the deadline the way the session does.
 *
 * The session reads `nextDeadlineMs` after every event and arms one timer for it; this
 * mirrors that so the tests exercise the same path rather than a simplified one.
 */
function run(config: EndpointingConfig, events: readonly EndpointingEvent[]): Replay {
  let state = initialEndpointingState();
  const turns: FinishedTurn[] = [];

  for (const event of events) {
    const decision = reduceEndpointing(config, state, event);
    state = decision.state;
    if (decision.turnEnded) {
      turns.push({ text: decision.text, reason: decision.reason, atMs: event.atMs });
    }
  }

  return { state, turns };
}

test("the silence timer fires at endpointingMs after a final transcript", () => {
  const { state } = run(defaults, [
    { type: "speech_started", atMs: 1_000 },
    { type: "partial", text: "what are your hours", atMs: 1_400 },
    { type: "final", text: "what are your hours?", atMs: 1_800 },
  ]);

  // Terminal punctuation, so no incremental delay: 1800 + 200.
  assert.equal(state.deadlineMs, 2_000);
  assert.equal(nextDeadlineMs(state), 2_000);
});

test("the turn ends when the silence deadline arrives", () => {
  const { turns } = run(defaults, [
    { type: "final", text: "what are your hours?", atMs: 1_800 },
    { type: "deadline", atMs: 2_000 },
  ]);

  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.text, "what are your hours?");
  assert.equal(turns[0]?.reason, "silence");
});

test("a deadline arriving early does not end the turn", () => {
  // The session re-arms on every event, so a stale timer from a previous deadline can
  // fire before the current one is due. Ending the turn on it would cut the caller off.
  const { turns, state } = run(defaults, [
    { type: "final", text: "hold on a moment", atMs: 1_800 },
    { type: "deadline", atMs: 1_900 },
  ]);

  assert.equal(turns.length, 0);
  // "moment" is not a dangling token, so this is a plain 200ms silence deadline and the
  // timer that fired at 1900 was simply early.
  assert.equal(state.deadlineMs, 2_000);
});

test("a provider turn_end pre-empts the pending silence timer", () => {
  const { turns, state } = run(defaults, [
    { type: "final", text: "what are your hours?", atMs: 1_800 },
    // Arrives 60ms in, well before the 200ms silence deadline. A real end-of-turn model
    // knows the sentence sounded finished, which is the entire reason to pay for one.
    { type: "turn_end", atMs: 1_860 },
  ]);

  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.reason, "provider");
  assert.equal(turns[0]?.atMs, 1_860);
  // The deadline is cleared, so the timer that was already armed is a no-op rather than
  // ending a second, empty turn.
  assert.equal(state.deadlineMs, null);
  assert.equal(nextDeadlineMs(state), null);
});

test("turn_end works from partials alone, before any final transcript", () => {
  // A provider with an end-of-turn model commits before it finalises, which is where the
  // latency saving comes from.
  const { turns } = run(defaults, [
    { type: "speech_started", atMs: 1_000 },
    { type: "partial", text: "what are your hours", atMs: 1_400 },
    { type: "turn_end", atMs: 1_500 },
  ]);

  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.text, "what are your hours");
  assert.equal(turns[0]?.reason, "provider");
});

test("a low-confidence turn_end is ignored and the silence timer stays in charge", () => {
  const config: EndpointingConfig = { ...defaults, endOfTurnThreshold: 0.7 };
  const { turns, state } = run(config, [
    { type: "final", text: "my order number is", atMs: 1_800 },
    { type: "turn_end", atMs: 1_850, confidence: 0.4 },
  ]);

  assert.equal(turns.length, 0);
  // Mid-sentence, so the deadline still carries the incremental delay: 1800 + 200 + 300.
  assert.equal(state.deadlineMs, 2_300);
});

test("a confident turn_end above the threshold ends the turn", () => {
  const config: EndpointingConfig = { ...defaults, endOfTurnThreshold: 0.7 };
  const { turns } = run(config, [
    { type: "final", text: "that's all thanks", atMs: 1_800 },
    { type: "turn_end", atMs: 1_850, confidence: 0.9 },
  ]);

  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.reason, "provider");
});

test("turn_end over silence does not end an empty turn", () => {
  // Some providers emit `turn_end` across a quiet stretch. Ending there would send the
  // model a blank user message and make the agent answer nothing.
  const { turns } = run(defaults, [{ type: "turn_end", atMs: 900 }]);
  assert.equal(turns.length, 0);
});

test("incrementalDelayMs extends a pause that sounds mid-sentence", () => {
  const { state } = run(defaults, [
    // The caller who says "my order number is..." and then reads it off a screen.
    // Endpointing alone would treat this pause as the end of the turn.
    { type: "final", text: "my order number is", atMs: 2_000 },
  ]);

  assert.equal(state.deadlineMs, 2_500);
});

test("a finished sentence gets no incremental delay", () => {
  const { state } = run(defaults, [{ type: "final", text: "yes that's right.", atMs: 2_000 }]);

  // Adding the delay here would slow every ordinary turn to protect the rare trailing
  // one, which is the tradeoff two separate knobs exist to avoid.
  assert.equal(state.deadlineMs, 2_200);
});

test("the mid-sentence heuristic reads trailing tokens, not sentence length", () => {
  assert.equal(soundsMidSentence("my order number is"), true);
  assert.equal(soundsMidSentence("I'd like to"), true);
  assert.equal(soundsMidSentence("can you check the"), true);
  assert.equal(soundsMidSentence("well, um"), true);
  // Punctuation other than terminal is stripped, so a trailing comma still counts.
  assert.equal(soundsMidSentence("the number is,"), true);

  assert.equal(soundsMidSentence("what are your hours?"), false);
  assert.equal(soundsMidSentence("that's all."), false);
  // No trailing dangling word, so it reads as a complete thought even unpunctuated.
  assert.equal(soundsMidSentence("I need to cancel my order"), false);
  assert.equal(soundsMidSentence(""), false);
  assert.equal(soundsMidSentence("   "), false);
});

test("zero incrementalDelayMs disables the mid-sentence extension", () => {
  const { state } = run({ ...defaults, incrementalDelayMs: 0 }, [
    { type: "final", text: "my order number is", atMs: 2_000 },
  ]);

  assert.equal(state.deadlineMs, 2_200);
});

test("resumed speech cancels the pending deadline", () => {
  const { state } = run(defaults, [
    { type: "final", text: "my order number is", atMs: 2_000 },
    // The caller found the number and carried on. A deadline left armed here would end
    // their turn mid-word.
    { type: "speech_started", atMs: 2_300 },
  ]);

  assert.equal(state.deadlineMs, null);
  assert.equal(nextDeadlineMs(state), null);
  assert.equal(state.isSpeaking, true);
});

test("a partial during a pause keeps the turn open", () => {
  const { state, turns } = run(defaults, [
    { type: "final", text: "my order number is", atMs: 2_000 },
    { type: "partial", text: "my order number is four four", atMs: 2_400 },
  ]);

  assert.equal(turns.length, 0);
  // No countdown while words are still arriving: a provider that emits partials through
  // a pause would otherwise never let the turn end.
  assert.equal(state.deadlineMs, null);
  assert.equal(state.text, "my order number is four four");
});

test("endOfTurnTimeoutMs caps how long a provider signal is waited for", () => {
  const config: EndpointingConfig = {
    ...defaults,
    // Deliberately shorter than the silence deadline, which is the only case where the
    // ceiling fires first — a provider that never commits must not stall the call.
    endOfTurnTimeoutMs: 150,
  };
  const { state } = run(config, [{ type: "final", text: "hello there", atMs: 3_000 }]);

  assert.equal(state.deadlineMs, 3_200);
  assert.equal(state.endOfTurnDeadlineMs, 3_150);
  // One timer, armed for whichever comes first.
  assert.equal(nextDeadlineMs(state), 3_150);
});

test("the end-of-turn ceiling firing first is reported as a timeout", () => {
  const config: EndpointingConfig = { ...defaults, endOfTurnTimeoutMs: 150 };
  const { turns } = run(config, [
    { type: "final", text: "hello there", atMs: 3_000 },
    { type: "deadline", atMs: 3_150 },
  ]);

  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.reason, "timeout");
});

test("with no endOfTurnTimeoutMs there is no ceiling to arm", () => {
  const { state } = run(defaults, [{ type: "final", text: "hello there", atMs: 3_000 }]);

  assert.equal(state.endOfTurnDeadlineMs, null);
  assert.equal(nextDeadlineMs(state), 3_200);
});

test("a deadline with nothing transcribed is not a turn", () => {
  const { turns, state } = run(defaults, [
    { type: "speech_started", atMs: 1_000 },
    // Breath or line noise: onset with no words behind it.
    { type: "final", text: "", atMs: 1_100 },
    { type: "deadline", atMs: 1_400 },
  ]);

  // Silence with nothing said is `hangupAfterSilenceSec`'s business, not a turn to
  // answer.
  assert.equal(turns.length, 0);
  assert.equal(state.deadlineMs, null);
});

test("the state resets after a turn so the next one starts clean", () => {
  const { state, turns } = run(defaults, [
    { type: "final", text: "first question?", atMs: 1_000 },
    { type: "deadline", atMs: 1_200 },
  ]);

  assert.equal(turns.length, 1);
  // Text left behind would be prepended to the next turn and sent to the model twice.
  assert.deepEqual(state, initialEndpointingState());
});

test("two turns in sequence each end on their own deadline", () => {
  const { turns } = run(defaults, [
    { type: "final", text: "first question?", atMs: 1_000 },
    { type: "deadline", atMs: 1_200 },
    { type: "speech_started", atMs: 4_000 },
    { type: "final", text: "second question?", atMs: 4_500 },
    { type: "deadline", atMs: 4_700 },
  ]);

  assert.equal(turns.length, 2);
  assert.equal(turns[0]?.text, "first question?");
  assert.equal(turns[1]?.text, "second question?");
});

test("an empty final keeps the text the partials established", () => {
  // Some providers close an utterance with an empty final after emitting partials.
  // Dropping the text there would lose the caller's turn entirely.
  const { turns } = run(defaults, [
    { type: "partial", text: "cancel my order", atMs: 1_000 },
    { type: "final", text: "", atMs: 1_400 },
    { type: "deadline", atMs: 1_600 },
  ]);

  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.text, "cancel my order");
});
