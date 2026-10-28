import assert from "node:assert/strict";
import { test } from "node:test";
import {
  countWords,
  initialBargeInState,
  isAcknowledgement,
  isPickupHello,
  reduceBargeIn,
  speakDelayMs,
  type BargeInConfig,
  type BargeInEvent,
  type BargeInState,
} from "./barge-in.js";

/**
 * The defaults from `conversationConfigSchema`, so these tests exercise the behaviour a
 * real agent gets rather than a configuration nobody runs.
 */
const defaults: BargeInConfig = {
  interruptionWordCount: 2,
  interruptionBackoffMs: 0,
  discardPreWelcomeUtterance: false,
};

/** What replaying a sequence of events produced. */
type Replay = {
  state: BargeInState;
  effects: readonly string[];
  interruptions: number;
};

/** Replays events from the initial state, which is how a real call arrives at one. */
function run(config: BargeInConfig, events: readonly BargeInEvent[]): Replay {
  let state = initialBargeInState();
  const effects: string[] = [];
  let interruptions = 0;

  for (const event of events) {
    const decision = reduceBargeIn(config, state, event);
    state = decision.state;
    effects.push(...decision.effects);
    if (decision.interrupted) interruptions += 1;
  }

  return { state, effects, interruptions };
}

test("counts words the way the interruption threshold means them", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("   "), 0);
  assert.equal(countWords("stop"), 1);
  // One word, not two. The default threshold of 2 exists so a single filler token
  // cannot interrupt, and a tokenizer that split on the hyphen would break that.
  assert.equal(countWords("mm-hm"), 1);
  assert.equal(countWords("  hold   on  "), 2);
});

test("speech during an agent turn cancels synthesis and clears buffered audio", () => {
  const { effects, state, interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
    { type: "partial", text: "wait stop", atMs: 1_260 },
  ]);

  assert.equal(interruptions, 1);
  assert.equal(state.interruptionCount, 1);
  // The whole reason the effects are values: audio buffers provider-side, so a chunk
  // written after the clear plays out over the caller. Forwarding must stop first, and
  // the clear must precede the synthesis cancel it compensates for.
  assert.deepEqual(effects, ["stop_forwarding", "clear_playback", "cancel_synthesis"]);
  // The agent is no longer speaking, so a later partial in the same utterance must not
  // interrupt a second time and inflate the metric.
  assert.equal(state.phase, "idle");
});

test("a one-word utterance does not interrupt when interruptionWordCount is 2", () => {
  const { effects, state, interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
    { type: "partial", text: "mm-hm", atMs: 1_240 },
  ]);

  assert.equal(interruptions, 0);
  assert.deepEqual(effects, []);
  // Still speaking, and still armed: the onset was real, so a second word arriving
  // later in the same utterance should still be able to interrupt.
  assert.equal(state.phase, "speaking");
  assert.equal(state.armedAtMs, 1_200);
});

test("a second word later in the same utterance completes the interruption", () => {
  const { effects, interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
    { type: "partial", text: "no", atMs: 1_240 },
    // Partials are cumulative, which is why the threshold reads the latest count
    // rather than summing across events.
    { type: "partial", text: "no wait", atMs: 1_400 },
  ]);

  assert.equal(interruptions, 1);
  assert.deepEqual(effects, ["stop_forwarding", "clear_playback", "cancel_synthesis"]);
});

test("listening noises are told apart from something to say", () => {
  assert.equal(isAcknowledgement("हाँ जी।"), true);
  assert.equal(isAcknowledgement("ठीक है"), true);
  assert.equal(isAcknowledgement("Haan ji"), true);
  assert.equal(isAcknowledgement("okay, right"), true);
  assert.equal(isAcknowledgement("हाँ, लेकिन कीमत क्या है?"), false);
  assert.equal(isAcknowledgement("नहीं"), false);
  assert.equal(isAcknowledgement("wait stop"), false);
  assert.equal(isAcknowledgement("ok ok ok ok"), false, "more than three words is talking");
  assert.equal(isAcknowledgement(""), false);
});

test("a hello is told apart from an answer", () => {
  assert.equal(isPickupHello("हेलो।"), true);
  assert.equal(isPickupHello("Hello? Hello?"), true);
  assert.equal(isPickupHello("हाँ हेलो"), true);
  assert.equal(isPickupHello("हाँ जी"), false, "listening noises alone are not a hello");
  assert.equal(isPickupHello("हेलो, कौन बोल रहा है?"), false);
  assert.equal(isPickupHello("hello hello hello hello"), false);
  assert.equal(isPickupHello(""), false);
});

test("«हाँ जी» while the agent talks does not cut it off, though it is two words", () => {
  // On Hindi calls this was the commonest interruption, and the agent then answered it.
  const { interruptions, state } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
    { type: "partial", text: "हाँ जी", atMs: 1_400 },
    { type: "final", text: "हाँ जी।", atMs: 1_500 },
  ]);

  assert.equal(interruptions, 0);
  assert.equal(state.phase, "speaking");
});

test("an acknowledgement that turns into a question interrupts once it does", () => {
  const { interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
    { type: "partial", text: "हाँ जी", atMs: 1_400 },
    { type: "partial", text: "हाँ जी लेकिन कीमत", atMs: 1_700 },
  ]);

  assert.equal(interruptions, 1);
});

test("speech onset alone does not interrupt at the default threshold", () => {
  // The contracts pull opposite ways here: `speech_started` is documented as the
  // earliest moment to stop talking, while `interruptionWordCount` is a backstop
  // against coughs. Acting on onset would make the word count dead config.
  const { effects, state } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
  ]);

  assert.deepEqual(effects, []);
  assert.equal(state.phase, "speaking");
});

test("interruptionWordCount of 1 interrupts on speech onset, before any transcript", () => {
  // Its documented meaning is "any noise is an interruption", so waiting for a
  // transcript would throw away the couple of hundred milliseconds that make barge-in
  // feel like a real interruption.
  const { effects, interruptions } = run({ ...defaults, interruptionWordCount: 1 }, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_200 },
  ]);

  assert.equal(interruptions, 1);
  assert.deepEqual(effects, ["stop_forwarding", "clear_playback", "cancel_synthesis"]);
});

test("a three-word threshold ignores a two-word utterance", () => {
  const { interruptions, state } = run({ ...defaults, interruptionWordCount: 3 }, [
    { type: "agent_started", atMs: 1_000 },
    { type: "partial", text: "hold on", atMs: 1_300 },
  ]);

  assert.equal(interruptions, 0);
  assert.equal(state.phase, "speaking");
});

test("interruptionBackoffMs holds the agent silent after being cut off", () => {
  const { state } = run({ ...defaults, interruptionBackoffMs: 500 }, [
    { type: "agent_started", atMs: 1_000 },
    { type: "partial", text: "stop talking", atMs: 1_400 },
  ]);

  // Measured from the interruption rather than from when buffered audio drains.
  assert.equal(state.speakableAtMs, 1_900);
  assert.equal(speakDelayMs(state, 1_400), 500);
  assert.equal(speakDelayMs(state, 1_800), 100);
  assert.equal(speakDelayMs(state, 1_900), 0);
  // Never negative: the caller awaits this value, and a negative delay would be a
  // timer that fires in the past on some runtimes and never on others.
  assert.equal(speakDelayMs(state, 5_000), 0);
});

test("zero backoff lets the agent answer immediately", () => {
  const { state } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "partial", text: "stop talking", atMs: 1_400 },
  ]);

  assert.equal(speakDelayMs(state, 1_400), 0);
});

test("the caller talking while the agent is idle is a turn, not an interruption", () => {
  const { effects, interruptions, state } = run(defaults, [
    { type: "speech_started", atMs: 500 },
    { type: "partial", text: "hello I have a question", atMs: 700 },
    { type: "final", text: "hello I have a question", atMs: 1_100 },
  ]);

  assert.equal(interruptions, 0);
  assert.deepEqual(effects, []);
  assert.equal(state.phase, "idle");
});

test("discardPreWelcomeUtterance ignores a reflex hello over the greeting", () => {
  // On an outbound call the "hello?" that overlaps the greeting is a reflex rather than
  // an answer, and treating it as the first user turn makes the agent respond to
  // nothing.
  const { effects, interruptions, state } = run({ ...defaults, discardPreWelcomeUtterance: true }, [
    { type: "welcome_started", atMs: 0 },
    { type: "speech_started", atMs: 200 },
    { type: "partial", text: "hello hello", atMs: 320 },
  ]);

  assert.equal(interruptions, 0);
  assert.deepEqual(effects, []);
  assert.equal(state.phase, "welcome");
  // Not even armed: arming would let the next partial interrupt the greeting, which is
  // precisely what the setting exists to prevent.
  assert.equal(state.armedAtMs, null);
});

test("without discardPreWelcomeUtterance the caller can talk over the greeting", () => {
  const { effects, interruptions } = run(defaults, [
    { type: "welcome_started", atMs: 0 },
    { type: "partial", text: "yes speaking", atMs: 300 },
  ]);

  assert.equal(interruptions, 1);
  assert.deepEqual(effects, ["stop_forwarding", "clear_playback", "cancel_synthesis"]);
});

test("discardPreWelcomeUtterance stops applying once the greeting is over", () => {
  const { interruptions } = run({ ...defaults, discardPreWelcomeUtterance: true }, [
    { type: "welcome_started", atMs: 0 },
    { type: "agent_stopped", atMs: 1_500 },
    { type: "agent_started", atMs: 3_000 },
    { type: "partial", text: "actually wait", atMs: 3_200 },
  ]);

  assert.equal(interruptions, 1);
});

test("a fresh utterance re-arms rather than inheriting the last one's progress", () => {
  const { state, interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "speech_started", atMs: 1_100 },
    { type: "partial", text: "um", atMs: 1_150 },
    // The agent finishes on its own; the cough never became an interruption.
    { type: "agent_stopped", atMs: 2_000 },
    { type: "agent_started", atMs: 4_000 },
    { type: "partial", text: "ok", atMs: 4_100 },
  ]);

  assert.equal(interruptions, 0);
  // Armed state from the first turn must not carry over, or a single stray word in a
  // later turn would interrupt on the strength of an onset from seconds earlier.
  assert.equal(state.armedAtMs, null);
});

test("one interruption per agent turn, however many partials follow", () => {
  const { interruptions, effects } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "partial", text: "stop it", atMs: 1_200 },
    { type: "partial", text: "stop it please", atMs: 1_400 },
    { type: "final", text: "stop it please", atMs: 1_800 },
  ]);

  // `userInterruptedAgent` is a headline metric; counting each partial would multiply
  // it by however many the transcriber happened to emit.
  assert.equal(interruptions, 1);
  assert.equal(effects.length, 3);
});

test("the late final of the caller's last turn does not cut off the reply to it", () => {
  // From a live Hindi call: the caller asked «उनके बारे में बताओ», endpointing ended the
  // turn, the reply began, and then the transcriber's final for those same words arrived.
  // Counted as an interruption, it killed the reply before a sound, and the caller sat
  // through 33 seconds of silence until they asked «कुछ पता लगा?».
  const { interruptions, state } = run(defaults, [
    { type: "speech_started", atMs: 1_000 },
    { type: "partial", text: "उनके बारे में", atMs: 1_400 },
    { type: "agent_started", atMs: 2_000 },
    { type: "final", text: "उनके बारे में बताओ।", atMs: 2_100 },
  ]);

  assert.equal(interruptions, 0);
  assert.equal(state.phase, "speaking");
});

test("speech that starts while the agent talks still interrupts it", () => {
  const { interruptions } = run(defaults, [
    { type: "speech_started", atMs: 500 },
    { type: "final", text: "पहला सवाल", atMs: 900 },
    { type: "agent_started", atMs: 2_000 },
    { type: "speech_started", atMs: 2_600 },
    { type: "partial", text: "रुको ज़रा", atMs: 2_900 },
  ]);

  assert.equal(interruptions, 1);
});

test("a transcriber that reports no onsets interrupts on words alone, as before", () => {
  const { interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "partial", text: "hold on", atMs: 1_300 },
  ]);

  assert.equal(interruptions, 1);
});

test("a finished caller turn stops an agent that is still talking, whatever its length", () => {
  const { effects, state, interruptions } = run(defaults, [
    { type: "agent_started", atMs: 1_000 },
    { type: "final", text: "hello", atMs: 1_500 },
    { type: "caller_turn", atMs: 1_700 },
  ]);

  assert.equal(interruptions, 1, "one word did not interrupt; the finished turn did");
  assert.deepEqual(effects, ["stop_forwarding", "clear_playback", "cancel_synthesis"]);
  assert.equal(state.phase, "idle");
});

test("a finished caller turn changes nothing when the agent is silent or greeting", () => {
  assert.equal(run(defaults, [{ type: "caller_turn", atMs: 500 }]).interruptions, 0);
  // The callee's "hello?" over an outbound greeting must not cut off who is calling.
  const greeting = run(defaults, [
    { type: "welcome_started", atMs: 0 },
    { type: "caller_turn", atMs: 800 },
  ]);
  assert.equal(greeting.interruptions, 0);
  assert.equal(greeting.state.phase, "welcome");
});
