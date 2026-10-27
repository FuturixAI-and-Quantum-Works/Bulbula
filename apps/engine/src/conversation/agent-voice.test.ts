import assert from "node:assert/strict";
import { test } from "node:test";
import type { SynthesisEvent, SynthesizerSession } from "@voxai/providers";
import { configureLogging } from "../log.js";
import { AgentVoice, type UtteranceKind } from "./agent-voice.js";
import type { BargeInConfig } from "./barge-in.js";
import { noMarks } from "./latency.js";

/**
 * The agent's voice driven with a fake synthesizer and a fake carrier.
 *
 * Both fakes write to one log, so a test can assert the order in which text reached the
 * synthesizer and audio, clears and marks reached the carrier.
 */

configureLogging("error");

/** An async stream the test pushes into, ending when closed. */
function channel<T>() {
  const items: T[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  const notify = () => {
    wake?.();
    wake = null;
  };
  return {
    push(item: T) {
      items.push(item);
      notify();
    },
    close() {
      closed = true;
      notify();
    },
    /** Items pushed and not yet consumed, so a test can wait for a pump to catch up. */
    pending: () => items.length,
    async *[Symbol.asyncIterator](): AsyncGenerator<T> {
      for (;;) {
        const next = items.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (closed) return;
        // eslint-disable-next-line no-await-in-loop -- a stream waits for each item in turn
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

const audio: SynthesisEvent = {
  type: "audio",
  chunk: { data: new Uint8Array(160), encoding: "mulaw", sampleRate: 8000, timestampMs: 0 },
};
const done: SynthesisEvent = { type: "done", characterCount: 6 };

/** A started voice over fakes, with the knobs and records a test needs. */
function makeVoice(config: Partial<BargeInConfig> = {}) {
  const log: string[] = [];
  const synthesis = channel<SynthesisEvent>();
  const started: UtteranceKind[] = [];
  const clock = { ms: 0 };

  const synthesizer: SynthesizerSession = {
    speak: async (text) => {
      log.push(`speak:${text}`);
    },
    flush: async () => {
      log.push("flush");
    },
    cancel: async () => {
      log.push("cancel");
    },
    events: synthesis,
    close: async () => {
      log.push("close");
      synthesis.close();
    },
  };

  const voice = new AgentVoice({
    callId: "call-test",
    media: {
      writeAudio: async () => {
        log.push("write");
      },
      clear: async () => {
        log.push("clear");
      },
      mark: async (name) => {
        log.push(`mark:${name}`);
      },
    },
    mediaAudio: { encoding: "mulaw", sampleRate: 8000 },
    bargeIn: {
      interruptionWordCount: 2,
      interruptionBackoffMs: 0,
      discardPreWelcomeUtterance: false,
      ...config,
    },
    now: () => clock.ms,
    isCallOver: () => false,
    safely: (_what, run) => run(),
    onAgentStarted: (kind) => {
      started.push(kind);
    },
  });
  voice.start(synthesizer);

  /** Waits for the pump to consume everything pushed, and to finish acting on it. */
  async function settled(): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (synthesis.pending() > 0) {
      if (Date.now() > deadline) throw new Error("timed out waiting for the synthesis pump");
      // eslint-disable-next-line no-await-in-loop -- polling
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  return { voice, log, synthesis, started, clock, settled };
}

test("a new turn aborts the previous turn's signal and makes it stale", async () => {
  const { voice } = makeVoice();
  const first = voice.beginTurn();
  assert.equal(first.isStale(), false);

  const second = voice.beginTurn();
  assert.equal(first.isStale(), true);
  assert.equal(first.signal.aborted, true);
  assert.equal(second.isStale(), false);
  assert.equal(second.signal.aborted, false);
  await voice.close();
});

test("abandoning a turn makes it stale before its signal aborts", async () => {
  const { voice } = makeVoice();
  const turn = voice.beginTurn();
  turn.startSpeaking();
  await turn.speak("Hello.");
  let staleWhenAborted: boolean | null = null;
  turn.signal.addEventListener("abort", () => {
    staleWhenAborted = turn.isStale();
  });

  await voice.hearCaller({ type: "partial", text: "wait stop", timestampMs: 0 });

  assert.equal(staleWhenAborted, true);
  await voice.close();
});

test("close aborts the current turn", async () => {
  const { voice } = makeVoice();
  const turn = voice.beginTurn();
  await voice.close();
  assert.equal(turn.signal.aborted, true);
});

test("a turn's audio reaches the carrier and is marked when the utterance ends", async () => {
  const { voice, log, synthesis, settled } = makeVoice();
  const turn = voice.beginTurn();
  turn.startSpeaking();
  await turn.speak("Hello.");
  await turn.finish();
  synthesis.push(audio);
  synthesis.push(done);
  await settled();

  assert.deepEqual(log, ["speak:Hello.", "flush", "write", "mark:utterance-1"]);
  await voice.close();
});

/** A second voice session, as one opened again in a new language. */
function nextSession(log: string[]) {
  const synthesis = channel<SynthesisEvent>();
  const session: SynthesizerSession = {
    speak: async (text) => {
      log.push(`next speak:${text}`);
    },
    flush: async () => {},
    cancel: async () => {},
    events: synthesis,
    close: async () => {
      log.push("next close");
      synthesis.close();
    },
  };
  return { session, synthesis };
}

test("a replaced voice finishes its line before it is closed, and the new one speaks", async () => {
  const { voice, log, synthesis, settled } = makeVoice();
  const turn = voice.beginTurn();
  turn.startSpeaking();
  await turn.speak("Sure, English.");
  await turn.finish();

  const next = nextSession(log);
  voice.replace(next.session);
  // The old session's line is still on its way, and still reaches the caller.
  synthesis.push(audio);
  synthesis.push(done);
  await settled();
  assert.deepEqual(log, ["speak:Sure, English.", "flush", "write", "mark:utterance-1", "close"]);

  await voice.say("Tuesday at ten.", "speaking");
  next.synthesis.push(audio);
  await settled();
  assert.deepEqual(log.slice(5), ["next speak:Tuesday at ten.", "write"]);
  await voice.close();
  assert.equal(log.at(-1), "next close");
});

test("an idle voice that is replaced is closed at once", async () => {
  const { voice, log } = makeVoice();
  voice.replace(nextSession(log).session);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(log, ["close"]);
  await voice.close();
});

test("the agent stays audible until the newest mark is echoed", async () => {
  const { voice, synthesis, settled } = makeVoice();
  const turn = voice.beginTurn();
  turn.startSpeaking();
  await turn.speak("Hello.");
  await turn.finish();
  synthesis.push(audio);
  synthesis.push(done);
  await settled();

  assert.equal(voice.isAudible(), true);
  voice.markReached("utterance-1");
  assert.equal(voice.isAudible(), false);
  await voice.close();
});

test("an echo for earlier audio does not end an utterance that has not sounded yet", async () => {
  const { voice, synthesis, settled } = makeVoice();
  await voice.say("Hi.", "welcome");
  synthesis.push(audio);
  synthesis.push(done);
  await settled();

  voice.beginTurn().startSpeaking();
  voice.markReached("utterance-1");

  assert.equal(voice.isAudible(), true);
  await voice.close();
});

test("caller words over the agent stop forwarding, clear, then cancel, and later chunks are dropped", async () => {
  const { voice, log, synthesis, settled } = makeVoice();
  const turn = voice.beginTurn();
  turn.startSpeaking();
  synthesis.push(audio);
  await settled();

  await voice.hearCaller({ type: "partial", text: "wait stop", timestampMs: 0 });

  assert.deepEqual(log.slice(-2), ["clear", "cancel"]);
  assert.equal(voice.interruptionCount(), 1);
  assert.equal(turn.isStale(), true);
  assert.equal(turn.signal.aborted, true);

  synthesis.push(audio);
  await settled();
  assert.equal(log.slice(log.indexOf("clear")).includes("write"), false);
  await voice.close();
});

test("after the greeting is heard, the caller's reply is not an interruption", async () => {
  const { voice, log, synthesis, settled } = makeVoice();
  await voice.say("Hello, this is the clinic.", "welcome");
  synthesis.push(audio);
  synthesis.push(done);
  await settled();
  voice.markReached("utterance-1");

  await voice.hearCaller({
    type: "final",
    text: "yes hello there",
    timestampMs: 0,
    audioDurationMs: 900,
  });

  assert.equal(log.includes("clear"), false);
  assert.equal(voice.interruptionCount(), 0);
  await voice.close();
});

test("discardPreWelcomeUtterance ignores speech over the greeting", async () => {
  const { voice, log, synthesis, settled } = makeVoice({ discardPreWelcomeUtterance: true });
  await voice.say("Hello, this is the clinic.", "welcome");
  synthesis.push(audio);
  await settled();

  await voice.hearCaller({
    type: "final",
    text: "hello who's this",
    timestampMs: 0,
    audioDurationMs: 900,
  });

  assert.equal(log.includes("clear"), false);
  await voice.close();
});

test("first-audio latency is credited only to the turn that produced it", async () => {
  const { voice, synthesis, clock, settled } = makeVoice();
  await voice.say("Hello.", "welcome");
  synthesis.push(audio);
  await settled();

  const turn = voice.beginTurn();
  assert.equal(turn.withFirstAudio(noMarks()).firstAudioAtMs, undefined);

  turn.startSpeaking();
  clock.ms = 40;
  synthesis.push(audio);
  await settled();
  assert.equal(turn.withFirstAudio(noMarks()).firstAudioAtMs, 40);
  await voice.close();
});

test("the backoff holds the agent after an interruption", async () => {
  const { voice, clock } = makeVoice({ interruptionBackoffMs: 500 });
  voice.beginTurn().startSpeaking();
  clock.ms = 1000;

  await voice.hearCaller({ type: "partial", text: "wait stop", timestampMs: 1000 });

  assert.equal(voice.speakDelayMs(), 500);
  clock.ms = 1600;
  assert.equal(voice.speakDelayMs(), 0);
  await voice.close();
});

test("onAgentStarted fires only when the agent starts from silence", async () => {
  const { voice, synthesis, started, settled } = makeVoice();
  await voice.say("Hello.", "welcome");
  assert.deepEqual(started, ["welcome"]);

  voice.beginTurn().startSpeaking();
  assert.deepEqual(started, ["welcome"]);

  synthesis.push(audio);
  synthesis.push(done);
  await settled();
  voice.markReached("utterance-1");

  voice.beginTurn().startSpeaking();
  assert.deepEqual(started, ["welcome", "speaking"]);
  await voice.close();
});

test("an echo arriving after an interruption changes nothing", async () => {
  const { voice, synthesis, settled } = makeVoice();
  voice.beginTurn().startSpeaking();
  synthesis.push(audio);
  synthesis.push(done);
  await settled();
  await voice.hearCaller({ type: "partial", text: "wait stop", timestampMs: 0 });

  voice.markReached("utterance-1");
  voice.beginTurn().startSpeaking();

  assert.equal(voice.isAudible(), true);
  await voice.close();
});
