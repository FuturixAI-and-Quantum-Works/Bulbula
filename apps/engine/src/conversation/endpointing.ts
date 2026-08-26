/**
 * Endpointing: deciding when the caller has finished their turn.
 *
 * The counterpart to barge-in, and the other decision that makes an agent feel human or
 * broken. `endpointingMs` is documented as "the single most consequential number in the
 * whole config" — too low and the agent talks over someone drawing breath, too high and
 * every exchange drags.
 *
 * ## Why this is a pure reducer over an injected clock
 *
 * Same reason as barge-in: the failure modes are all about timing, and none of them are
 * reproducible against a live provider. So this owns no timer. It returns *when* the
 * turn should end, and the session arms a real timer for that instant. A test asserts
 * the deadline arithmetic directly; the only thing left untested is `setTimeout`, which
 * is not ours to verify.
 *
 * ## The three ways a turn can end, in priority order
 *
 * 1. **The provider's `turn_end`.** A real end-of-turn model that understands whether a
 *    sentence *sounded* finished, which a silence timer fundamentally cannot. When it
 *    arrives it pre-empts any pending timer immediately — that is the entire value of
 *    paying for a provider that has one.
 * 2. **The silence timer**, at `endpointingMs` after the last speech. What every
 *    provider without an end-of-turn model falls back to.
 * 3. **`endOfTurnTimeoutMs`**, a ceiling on waiting for (1). Documented as existing so
 *    "a model that never commits cannot stall the call". Without it, a provider that
 *    goes quiet holds the turn open forever.
 *
 * ## Why `incrementalDelayMs` is not just a bigger `endpointingMs`
 *
 * It applies only to a pause that sounds *mid-sentence*: "my order number is..." and
 * then the caller reads it off a screen. Endpointing alone treats that pause as the end
 * of the turn and the agent answers a question that has not been asked. Folding it into
 * `endpointingMs` would slow every ordinary turn to protect the rare trailing one, which
 * is the tradeoff the two separate knobs exist to avoid.
 */

/** The tuning fields this decision reads, from `TranscriberConfig` and `ConversationConfig`. */
export type EndpointingConfig = {
  /** `transcriber.endpointingMs`. Silence after speech before the turn is done. */
  readonly endpointingMs: number;
  /** `conversation.incrementalDelayMs`. Extra wait when the pause sounds mid-sentence. */
  readonly incrementalDelayMs: number;
  /**
   * `transcriber.endOfTurnTimeoutMs`. Ceiling on waiting for the provider's own signal.
   * Absent on a provider with no end-of-turn model, where there is nothing to wait for.
   */
  readonly endOfTurnTimeoutMs?: number;
  /**
   * `transcriber.endOfTurnThreshold`. Confidence at which the provider's `turn_end` is
   * believed. Absent means any `turn_end` is trusted.
   */
  readonly endOfTurnThreshold?: number;
};

export type EndpointingEvent =
  /** `TranscriptEvent.speech_started`. Cancels any pending deadline. */
  | { readonly type: "speech_started"; readonly atMs: number }
  /** `TranscriptEvent.partial`. Text is cumulative within the utterance. */
  | { readonly type: "partial"; readonly text: string; readonly atMs: number }
  /** `TranscriptEvent.final`. Starts the silence countdown. */
  | { readonly type: "final"; readonly text: string; readonly atMs: number }
  /** `TranscriptEvent.turn_end` from a provider with its own end-of-turn model. */
  | {
      readonly type: "turn_end";
      readonly atMs: number;
      readonly confidence?: number;
    }
  /** The timer the session armed has fired. */
  | { readonly type: "deadline"; readonly atMs: number };

export type EndpointingState = {
  /** Whether the caller is mid-utterance. */
  readonly isSpeaking: boolean;
  /**
   * When the turn ends if nothing else happens, or null when no countdown is running.
   *
   * Absolute rather than a remaining duration, so the reducer needs no clock of its own
   * and re-arming is idempotent.
   */
  readonly deadlineMs: number | null;
  /**
   * Hard ceiling on waiting for the provider's `turn_end`, once speech has stopped.
   *
   * Tracked separately from `deadlineMs` because they answer different questions: the
   * deadline is "has there been enough silence", this is "has the provider had long
   * enough to commit". The session arms whichever is sooner.
   */
  readonly endOfTurnDeadlineMs: number | null;
  /** Text accumulated for the turn, from the last `final` or the latest `partial`. */
  readonly text: string;
};

export function initialEndpointingState(): EndpointingState {
  return { isSpeaking: false, deadlineMs: null, endOfTurnDeadlineMs: null, text: "" };
}

/**
 * Whether a pause here sounds like the middle of a sentence.
 *
 * A heuristic, and deliberately a cheap one. Terminal punctuation from the transcriber
 * is the strongest available signal that a sentence closed, and a trailing conjunction
 * or preposition is the strongest that it did not: "my number is" and "I'd like to"
 * cannot be the end of a turn, whatever the silence says.
 *
 * The false-positive direction is chosen on purpose. Treating a finished sentence as
 * mid-sentence costs `incrementalDelayMs` of extra latency once; treating an unfinished
 * one as finished makes the agent answer a question the caller has not asked, and the
 * caller then repeats themselves over the reply.
 */
export function soundsMidSentence(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return false;

  // Terminal punctuation: the transcriber believes the sentence closed.
  if (/[.!?]$/.test(trimmed)) return false;

  // A trailing token that cannot end an English sentence. Kept short rather than
  // exhaustive: every entry has to be a word that is *never* a plausible turn ending,
  // and a longer list would start adding words that sometimes are.
  const danglingWords = new Set([
    "and",
    "but",
    "or",
    "so",
    "because",
    "if",
    "the",
    "a",
    "an",
    "my",
    "your",
    "is",
    "was",
    "are",
    "to",
    "for",
    "of",
    "at",
    "with",
    "about",
    "it's",
    "i'm",
    "that",
    "like",
    "um",
    "uh",
  ]);

  const words = trimmed.toLowerCase().split(/\s+/);
  const last = words[words.length - 1];
  if (last === undefined) return false;

  // Trailing punctuation other than terminal is stripped, so "is," still counts.
  return danglingWords.has(last.replace(/[^a-z']/g, ""));
}

export type EndpointingDecision = {
  readonly state: EndpointingState;
  /** Set when the caller's turn is over and the agent should respond. */
  readonly turnEnded: boolean;
  /** The finished turn's text. Only meaningful when `turnEnded`. */
  readonly text: string;
  /**
   * Why the turn ended, for the latency record and for diagnosing an agent that
   * interrupts. `provider` means a real end-of-turn model committed; `silence` means our
   * timer fired; `timeout` means the provider never committed and the ceiling caught it.
   */
  readonly reason: "provider" | "silence" | "timeout" | null;
};

/**
 * Folds one event into the endpointing state.
 *
 * Pure. The session reads `state.deadlineMs` and `state.endOfTurnDeadlineMs` after every
 * call and arms a timer for whichever is sooner.
 */
export function reduceEndpointing(
  config: EndpointingConfig,
  state: EndpointingState,
  event: EndpointingEvent,
): EndpointingDecision {
  switch (event.type) {
    case "speech_started":
      // Speech cancels any countdown. A caller who pauses and resumes has not finished,
      // and leaving the deadline armed would end their turn mid-word.
      return quiet({ ...state, isSpeaking: true, deadlineMs: null, endOfTurnDeadlineMs: null });

    case "partial":
      // Partials keep the turn open and refresh the text. No deadline while words are
      // still arriving: the countdown belongs to silence, and a provider that emits
      // partials during a pause would otherwise never let the turn end.
      return quiet({
        ...state,
        isSpeaking: true,
        deadlineMs: null,
        endOfTurnDeadlineMs: null,
        text: event.text,
      });

    case "final": {
      // A final transcript is where the silence countdown starts: the provider has
      // committed to these words, and what happens next is either more speech or the
      // end of the turn.
      const text = event.text === "" ? state.text : event.text;
      const wait =
        config.endpointingMs +
        (soundsMidSentence(text) ? config.incrementalDelayMs : 0);

      return quiet({
        isSpeaking: false,
        deadlineMs: event.atMs + wait,
        endOfTurnDeadlineMs:
          config.endOfTurnTimeoutMs === undefined
            ? null
            : event.atMs + config.endOfTurnTimeoutMs,
        text,
      });
    }

    case "turn_end": {
      // A provider's end-of-turn model understands whether the sentence sounded
      // finished, which is strictly better information than elapsed silence — so it
      // pre-empts the timer rather than racing it.
      if (
        config.endOfTurnThreshold !== undefined &&
        event.confidence !== undefined &&
        event.confidence < config.endOfTurnThreshold
      ) {
        // Below the configured confidence the provider is guessing, so the silence timer
        // stays in charge and this event is ignored.
        return quiet(state);
      }

      // Nothing said yet: some providers emit `turn_end` over a silent stretch, and
      // ending an empty turn would send the model a blank user message.
      if (state.text.trim() === "") return quiet(state);

      return {
        state: { ...initialEndpointingState() },
        turnEnded: true,
        text: state.text,
        reason: "provider",
      };
    }

    case "deadline": {
      // The session arms one timer for the sooner of the two deadlines, so which one
      // fired has to be worked out here rather than assumed.
      const silenceDue = state.deadlineMs !== null && event.atMs >= state.deadlineMs;
      const endOfTurnDue =
        state.endOfTurnDeadlineMs !== null && event.atMs >= state.endOfTurnDeadlineMs;

      if (!silenceDue && !endOfTurnDue) return quiet(state);
      if (state.text.trim() === "") {
        // Silence with nothing transcribed is not a turn. It is either a quiet line or a
        // caller who has stepped away, which is what `hangupAfterSilenceSec` and
        // `checkIfUserOnline` handle instead.
        return quiet({ ...state, deadlineMs: null, endOfTurnDeadlineMs: null });
      }

      return {
        state: { ...initialEndpointingState() },
        turnEnded: true,
        text: state.text,
        // The silence timer is reported in preference to the ceiling when both are due,
        // because it is the one that describes what actually happened: the caller
        // stopped talking. `timeout` is reserved for the case where the ceiling fired
        // while the silence timer was still running, which only happens when
        // `endOfTurnTimeoutMs` is shorter than `endpointingMs`.
        reason: silenceDue ? "silence" : "timeout",
      };
    }
  }
}

function quiet(state: EndpointingState): EndpointingDecision {
  return { state, turnEnded: false, text: "", reason: null };
}

/**
 * The next instant a timer should fire, or null when nothing is pending.
 *
 * The session arms one timer rather than two, because two timers means two
 * cancellations to get right on every barge-in and a leaked handle per turn when one is
 * forgotten.
 */
export function nextDeadlineMs(state: EndpointingState): number | null {
  const { deadlineMs, endOfTurnDeadlineMs } = state;
  if (deadlineMs === null) return endOfTurnDeadlineMs;
  if (endOfTurnDeadlineMs === null) return deadlineMs;
  return Math.min(deadlineMs, endOfTurnDeadlineMs);
}
