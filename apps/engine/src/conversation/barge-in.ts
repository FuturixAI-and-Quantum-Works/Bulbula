/**
 * Barge-in: deciding when the caller has actually interrupted, and what to do about it.
 *
 * ## Why this is a pure reducer
 *
 * Barge-in is the single most timing-sensitive decision in the product and the one
 * least amenable to testing against a live call: reproducing "caller coughed 40ms into
 * the agent's third sentence" over a real socket is not something anyone will do twice.
 * So the decision is a function of (config, state, event) with no clock, no socket, and
 * no provider — every timestamp arrives on the event. The effects it returns are
 * described rather than performed, which is what lets a test assert the *ordering*
 * below without a synthesizer.
 *
 * ## Why `speech_started` alone does not interrupt
 *
 * The two contracts pull in opposite directions, and both are right.
 * `TranscriptEvent.speech_started` is documented as "the earliest possible moment to
 * stop the agent talking". `interruptionWordCount` is documented as a backstop so "a
 * cough or a 'mm-hm' should not cut the agent off mid-sentence". Acting on
 * `speech_started` would make every cough an interruption and render the word count
 * dead config.
 *
 * The resolution: `speech_started` *arms* the interruption and nothing more. The
 * interruption fires when a partial transcript proves there were really words. The one
 * exception is `interruptionWordCount: 1`, which its own documentation defines as "any
 * noise is an interruption" — there, speech onset is the whole signal and waiting for
 * a transcript would throw away the couple of hundred milliseconds that make barge-in
 * feel real.
 *
 * ## Why the effect order is load-bearing
 *
 * `stop_forwarding` first, then `clear_playback`, then `cancel_synthesis`. Not
 * arbitrary:
 *
 * - `stop_forwarding` is a local flag flip, so it is free and takes effect instantly.
 *   It has to come before `clear_playback`, because any chunk written *after* a clear
 *   lands in the freshly emptied buffer and plays out over the caller — the exact
 *   symptom clearing was meant to fix.
 * - `clear_playback` next, because it is the only one that affects what the caller is
 *   hearing *right now*. Audio buffers provider-side, so several hundred milliseconds
 *   of the agent's speech are already queued at the carrier; cancelling synthesis does
 *   nothing about those.
 * - `cancel_synthesis` last. It is a network round trip to the TTS provider and stops
 *   audio nobody has heard yet, so it is the least urgent of the three despite being
 *   the one that sounds most like "stop talking".
 */

/** The tuning fields from `ConversationConfig` that this decision reads. */
export type BargeInConfig = {
  /** `conversation.interruptionWordCount`. */
  readonly interruptionWordCount: number;
  /** `conversation.interruptionBackoffMs`. */
  readonly interruptionBackoffMs: number;
  /** `conversation.discardPreWelcomeUtterance`. */
  readonly discardPreWelcomeUtterance: boolean;
};

/**
 * What the agent's audio is doing.
 *
 * `welcome` is separate from `speaking` only because `discardPreWelcomeUtterance`
 * treats it differently: the "hello?" that overlaps an outbound greeting is a reflex,
 * not a turn, and answering it makes the agent respond to nothing.
 */
export type AgentPhase = "idle" | "welcome" | "speaking";

/**
 * What the reducer reacts to.
 *
 * The `atMs` values come from two clocks. Caller events carry the transcriber's
 * `timestampMs`: milliseconds of caller audio since the media stream opened. Agent events
 * carry the session clock, which starts at the same `start` frame. Carriers stream caller
 * audio continuously, so the two advance together, and the transcriber's reading trails by
 * its recognition lag. The reducer never compares the two except through `speakableAtMs`.
 */
export type BargeInEvent =
  /** The agent's greeting started playing. */
  | { readonly type: "welcome_started"; readonly atMs: number }
  /** An ordinary agent turn started playing. */
  | { readonly type: "agent_started"; readonly atMs: number }
  /** The agent finished, or was cut off, and is no longer producing audio. */
  | { readonly type: "agent_stopped"; readonly atMs: number }
  /** `TranscriptEvent.speech_started`: onset, with no text yet. */
  | { readonly type: "speech_started"; readonly atMs: number }
  /** `TranscriptEvent.partial`. Text is cumulative within an utterance. */
  | { readonly type: "partial"; readonly text: string; readonly atMs: number }
  /** `TranscriptEvent.final`. */
  | { readonly type: "final"; readonly text: string; readonly atMs: number }
  /**
   * Endpointing decided the caller finished a turn. If the agent is still audible, its
   * reply would otherwise play out ahead of the answer, and the caller hears the agent
   * talk over them and then answer late.
   */
  | { readonly type: "caller_turn"; readonly atMs: number };

/**
 * An action the session performs, in the order returned.
 *
 * Described rather than performed so the ordering above is a testable property rather
 * than a comment nobody can check.
 */
export type BargeInEffect = "stop_forwarding" | "clear_playback" | "cancel_synthesis";

export type BargeInState = {
  readonly phase: AgentPhase;
  /**
   * Speech onset seen while the agent was talking, not yet confirmed as words.
   *
   * Null once confirmed or once the utterance ended, so a second cough in the same
   * turn re-arms rather than inheriting the first one's progress.
   */
  readonly armedAtMs: number | null;
  /**
   * Earliest time the agent may start speaking again.
   *
   * Absolute rather than a countdown so the reducer stays pure — a duration would need
   * a clock to interpret.
   */
  readonly speakableAtMs: number;
  /** Interruptions this call, for `ConversationMetrics.userInterruptedAgent`. */
  readonly interruptionCount: number;
  /**
   * Whether the transcriber reports speech onsets at all. Once it has, words count as an
   * interruption only when their onset came while the agent was audible. See the
   * `partial` case.
   */
  readonly reportsSpeechStarts: boolean;
};

export function initialBargeInState(): BargeInState {
  return {
    phase: "idle",
    armedAtMs: null,
    speakableAtMs: 0,
    interruptionCount: 0,
    reportsSpeechStarts: false,
  };
}

/**
 * Counts words the way the interruption threshold means them.
 *
 * Whitespace-split, which counts "mm-hm" as one word — which is the point.
 * `interruptionWordCount` defaults to 2 precisely so that a single filler token does
 * not qualify, and a cleverer tokenizer that split hyphens would quietly break that.
 */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word !== "").length;
}

/**
 * Words a caller says to show they are listening, not to take the turn.
 *
 * Hindi callers say «हाँ जी» or «अच्छा» all through an agent's reply. Counted as speech,
 * two of them met `interruptionWordCount`, so the agent stopped mid-sentence and then
 * answered «हाँ जी» as if it were a question: what callers heard as being cut off, and as a
 * loop when it happened every few seconds. Written out in Devanagari and romanised, since
 * the transcriber returns either, with English for agents that speak it.
 */
const ACKNOWLEDGEMENTS: ReadonlySet<string> = new Set([
  "हाँ",
  "हां",
  "हा",
  "जी",
  "हम्म",
  "हम",
  "हूँ",
  "हूं",
  "अच्छा",
  "ठीक",
  "है",
  "ओके",
  "haan",
  "han",
  "haa",
  "ji",
  "jee",
  "achha",
  "accha",
  "acha",
  "theek",
  "thik",
  "hai",
  "hmm",
  "hm",
  "mm",
  "mhm",
  "mm-hmm",
  "uh-huh",
  "ok",
  "okay",
  "yeah",
  "yes",
  "yep",
  "right",
  "sure",
]);

/**
 * Whether an utterance is only listening noises, such as «हाँ जी» or "okay, right".
 *
 * Three words at most: a caller who says more than that has something to say.
 */
export function isAcknowledgement(text: string): boolean {
  const words = text
    .toLowerCase()
    // Punctuation, including the danda, which the transcriber adds to Hindi.
    .replace(/[.,!?;:।॥"'…]/g, " ")
    .split(/\s+/)
    .filter((word) => word !== "");
  return words.length > 0 && words.length <= 3 && words.every((word) => ACKNOWLEDGEMENTS.has(word));
}

/** What a callee says as they pick up, before they know who is calling. */
const PICKUP_HELLOS: ReadonlySet<string> = new Set([
  "हेलो",
  "हैलो",
  "हलो",
  "हल्लो",
  "hello",
  "helo",
  "hallo",
  "hullo",
  "hi",
  "hey",
]);

/**
 * Whether an utterance is only a hello, such as «हेलो» or "hello, hello?".
 *
 * Said over the greeting, it is the callee picking up, and the greeting already answers
 * it. Answered as a turn of its own, it got a second introduction straight after the
 * first. Listening noises count too, so «हाँ हेलो» is still only a hello.
 */
export function isPickupHello(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[.,!?;:।॥"'…]/g, " ")
    .split(/\s+/)
    .filter((word) => word !== "");
  return (
    words.length > 0 &&
    words.length <= 3 &&
    words.some((word) => PICKUP_HELLOS.has(word)) &&
    words.every((word) => PICKUP_HELLOS.has(word) || ACKNOWLEDGEMENTS.has(word))
  );
}

/** The interruption's effects, in the order the session must apply them. */
const interruptEffects: readonly BargeInEffect[] = [
  "stop_forwarding",
  "clear_playback",
  "cancel_synthesis",
];

export type BargeInDecision = {
  readonly state: BargeInState;
  readonly effects: readonly BargeInEffect[];
  /**
   * Whether this event cut the agent off, so the turn can be recorded with
   * `TranscriptTurn.interrupted` set. A transcript full of interrupted agent turns is
   * the only evidence that an agent talks too long.
   */
  readonly interrupted: boolean;
};

/** Whether the agent is producing audio a caller could talk over. */
function isAgentAudible(phase: AgentPhase): boolean {
  return phase === "welcome" || phase === "speaking";
}

/**
 * Folds one event into the barge-in state.
 *
 * Never throws and never performs I/O. An event that means nothing in the current
 * phase — a partial while the agent is idle, which is just the caller taking their
 * turn — returns the state unchanged with no effects.
 */
export function reduceBargeIn(
  config: BargeInConfig,
  state: BargeInState,
  event: BargeInEvent,
): BargeInDecision {
  switch (event.type) {
    case "welcome_started":
      return unchanged({ ...state, phase: "welcome", armedAtMs: null });

    case "agent_started":
      return unchanged({ ...state, phase: "speaking", armedAtMs: null });

    case "agent_stopped":
      return unchanged({ ...state, phase: "idle", armedAtMs: null });

    case "speech_started": {
      const heard = state.reportsSpeechStarts ? state : { ...state, reportsSpeechStarts: true };
      if (!isAgentAudible(heard.phase)) return unchanged(heard);
      if (heard.phase === "welcome" && config.discardPreWelcomeUtterance) {
        // Deliberately not even armed. Arming would let a later partial interrupt the
        // greeting, which is exactly what this setting exists to prevent.
        return unchanged(heard);
      }

      // The documented meaning of 1 is "any noise is an interruption", so onset is the
      // whole signal and there is nothing to wait for.
      if (config.interruptionWordCount <= 1) {
        return interrupt(config, heard, event.atMs);
      }

      return unchanged({ ...heard, armedAtMs: event.atMs });
    }

    case "partial":
    case "final": {
      if (!isAgentAudible(state.phase)) return unchanged(state);
      if (state.phase === "welcome" && config.discardPreWelcomeUtterance) {
        return unchanged(state);
      }

      // Words from speech that began before the agent started are the tail of the
      // caller's previous turn, not an interruption: a transcriber's final often lands
      // after endpointing has ended the turn and the reply has begun. Counting it killed
      // that reply before it made a sound, and the caller heard nothing until they
      // spoke again. `agent_started` disarms, so only an onset heard while the agent was
      // audible arms. A transcriber that never reports onsets keeps the old rule.
      if (state.reportsSpeechStarts && state.armedAtMs === null) {
        return unchanged(state);
      }

      // Partials are cumulative within an utterance, so the latest one's count is the
      // count so far rather than something to accumulate across events.
      if (countWords(event.text) < config.interruptionWordCount) {
        return unchanged(state);
      }

      // Listening noises are not an interruption however many there are. Partials being
      // cumulative, an acknowledgement that turns into a question interrupts once it does.
      if (isAcknowledgement(event.text)) return unchanged(state);

      return interrupt(config, state, event.atMs);
    }

    case "caller_turn":
      // No word count here: the caller has finished speaking, so this is no longer a
      // guess about a cough. Whatever they said is about to be answered.
      //
      // The greeting is the exception. On an outbound call the callee says "hello?" as
      // they pick up, over the greeting, and cutting the greeting off for that loses the
      // one line that says who is calling. A greeting is short, so the answer waits for it.
      // A caller who says more than `interruptionWordCount` words still interrupts it
      // through the `partial` and `final` cases above.
      if (state.phase !== "speaking") return unchanged(state);
      return interrupt(config, state, event.atMs);
  }
}

function unchanged(state: BargeInState): BargeInDecision {
  return { state, effects: [], interrupted: false };
}

function interrupt(config: BargeInConfig, state: BargeInState, atMs: number): BargeInDecision {
  return {
    state: {
      phase: "idle",
      armedAtMs: null,
      // Backoff runs from the interruption, not from when the agent's audio finally
      // drains. Zero lets it answer immediately, which is what produces the
      // both-parties-cutting-each-other-off spiral the config exists to damp.
      speakableAtMs: atMs + config.interruptionBackoffMs,
      interruptionCount: state.interruptionCount + 1,
      reportsSpeechStarts: state.reportsSpeechStarts,
    },
    effects: interruptEffects,
    interrupted: true,
  };
}

/**
 * How long the agent must wait before speaking, given the clock.
 *
 * Returns 0 when it may speak now. A duration rather than a boolean so the caller can
 * `await` it instead of polling, and so a test can assert the backoff exactly.
 *
 * `speakableAtMs` is in caller-audio time and `nowMs` in session time, so the backoff is
 * measured from when the caller spoke, which shortens it by the transcriber's lag. That is
 * intended: the backoff runs from the interruption.
 */
export function speakDelayMs(state: BargeInState, nowMs: number): number {
  return Math.max(0, state.speakableAtMs - nowMs);
}
