import { appError, type AudioProfile } from "@voxai/core";
import {
  durationMsForBytes,
  type AudioChunk,
  type MediaSession,
  type SynthesizerSession,
  type TranscriptEvent,
} from "@voxai/providers";
import { log, logError } from "../log.js";
import { toAudioProfile } from "./audio-format.js";
import {
  initialBargeInState,
  reduceBargeIn,
  speakDelayMs,
  type BargeInConfig,
  type BargeInEffect,
  type BargeInState,
} from "./barge-in.js";
import { mark, type LatencyMarks } from "./latency.js";

/**
 * The agent's voice on a live call: what it says, whether the caller can still hear it, and
 * what an interruption stops.
 *
 * ## What it owns
 *
 * Session starts a turn, starts speaking within it or says a fixed line, passes caller
 * transcript events and carrier mark echoes in, and asks whether the agent is audible and
 * how long the backoff holds it. Everything behind that lives here:
 *
 * - the synthesizer session and the media output (`writeAudio`, `clear`, `mark`),
 * - generation fencing, and the abort signal the model and tools are given,
 * - the forwarding flag,
 * - marks and the barge-in phase they decide,
 * - first-audio latency,
 * - the stop-forwarding, then clear, then cancel ordering on an interruption.
 *
 * Each of those is written from more than one place: speaking, the synthesis pump, an
 * interruption and a mark echo. Kept together, every barge-in bug has one file to look in.
 *
 * ## What "audible" means
 *
 * The agent is audible until the carrier echoes the mark written behind its newest audio,
 * not until generation finishes. Ending the phase when the model stops leaves the tail of a
 * reply, still playing, impossible to interrupt; never ending it after a fixed line, which
 * no model turn follows, makes the caller's reply to a greeting count as an interruption.
 * An echo only ends the phase when it is for the newest mark and the current utterance has
 * already sounded, so an echo for older audio cannot end one that has not started playing.
 *
 * ## Why `hearCaller` may be called with `void`
 *
 * It folds the event into the reducer, and on an interruption abandons the turn, forgets
 * pending marks and stops forwarding, all synchronously before its first await. Session
 * calls it without awaiting and runs endpointing straight after, and by then the
 * interruption has already taken effect.
 *
 * ## Why the reducer stays in `barge-in.ts`
 *
 * The decision of whether the caller interrupted is a pure function with its own tests, and
 * stays one. This module performs the effects that decision describes.
 */

/** A greeting is told apart only because `discardPreWelcomeUtterance` treats it differently. */
export type UtteranceKind = "welcome" | "speaking";

/** What the transcriber reports about the caller, minus its errors. */
export type CallerSpeech = Exclude<TranscriptEvent, { type: "error" }>;

export type AgentVoiceParams = {
  readonly callId: string;
  /** The output half of the call's media session. */
  readonly media: Pick<MediaSession, "writeAudio" | "clear" | "mark">;
  /** The media leg's format; synthesised audio is converted to it. */
  readonly mediaAudio: AudioProfile;
  readonly bargeIn: BargeInConfig;
  /** The session clock: milliseconds since the media stream's `start` frame. */
  readonly now: () => number;
  /** True once the call has ended; the pump stops forwarding. */
  readonly isCallOver: () => boolean;
  /** Runs a provider call that has no error channel, logging rather than throwing. */
  readonly safely: (what: string, run: () => Promise<void>) => Promise<void>;
  /** The agent became audible after silence. Session counts `agentInterruptedUser` here. */
  readonly onAgentStarted: (kind: UtteranceKind) => void;
  /**
   * The caller cut the agent off. Session uses it to shorten the reply in the model's
   * history to what the caller heard.
   */
  readonly onInterrupted?: () => void;
  /** The caller has heard everything the agent queued, and it is silent again. */
  readonly onFinishedSpeaking?: () => void;
};

/**
 * A turn's abort controller and generation number.
 *
 * The generation number is what makes cancellation reliable. An `AbortSignal` stops new
 * work but cannot un-schedule a microtask that has already resolved, so a synthesis chunk
 * can arrive *after* the abort and still be written to the caller. Every write checks its
 * generation against the current one, which turns that race into a dropped chunk instead of
 * the agent talking over an interruption.
 */
type Turn = {
  readonly generation: number;
  readonly controller: AbortController;
};

/** A turn waiting for its first audio, so its latency can be recorded complete. */
type FirstAudioWaiter = {
  readonly generation: number;
  readonly settle: () => void;
};

/** One model reply: the unit an interruption abandons. */
export type VoiceTurn = {
  readonly generation: number;
  /** Given to the model and to tools, so an interruption stops them at the provider. */
  readonly signal: AbortSignal;
  readonly isStale: () => boolean;
  /** The model's first token arrived: the agent is now talking. */
  readonly startSpeaking: () => void;
  readonly speak: (text: string) => Promise<void>;
  /** End of the utterance, so the provider synthesises what it holds. */
  readonly finish: () => Promise<void>;
  /** Adds this turn's first-audio instants, when the pump has seen any. */
  readonly withFirstAudio: (marks: LatencyMarks) => LatencyMarks;
  /**
   * Waits for this turn's first audio, up to `timeoutMs`, then adds its instants.
   *
   * Needed because generation usually ends before the synthesizer's first audio arrives,
   * so adding them at that moment found nothing and no turn ever had a complete latency.
   * Resolves early, without them, if the turn is abandoned.
   */
  readonly awaitFirstAudio: (marks: LatencyMarks, timeoutMs: number) => Promise<LatencyMarks>;
};

export class AgentVoice {
  private readonly params: AgentVoiceParams;

  private bargeIn: BargeInState = initialBargeInState();
  private synthesizer: SynthesizerSession | null = null;
  /** Whether text sent to `synthesizer` has not yet come back as a finished utterance. */
  private isSynthesizing = false;
  /**
   * A session `replace` took over from while it was still speaking. It finishes what it
   * was given, and is closed when it does, or at once on an interruption.
   */
  private retiring: SynthesizerSession | null = null;

  private turn: Turn = { generation: 0, controller: new AbortController() };
  /**
   * Whether audio from the current turn may still be forwarded.
   *
   * Set false by the barge-in `stop_forwarding` effect, which must take effect before the
   * provider's buffer is cleared — a chunk written after a clear lands in the freshly
   * emptied buffer and plays over the caller.
   */
  private isForwarding = false;
  /** Numbers marks so each name is unique; an old echo can never pass for the newest. */
  private markSequence = 0;
  /**
   * The newest mark written with no agent audio queued after it, or null.
   *
   * When the carrier echoes this mark, the caller has heard everything the agent queued,
   * and only then is the agent no longer audible. Ending the phase any earlier, when
   * generation finishes, leaves the tail of a reply impossible to interrupt; never ending
   * it after a fixed line makes the caller's next reply count as an interruption.
   */
  private drainMark: string | null = null;
  /**
   * Set when the agent starts an utterance, cleared by its first forwarded chunk.
   *
   * While set, an echoed mark belongs to audio from before this utterance, so it must not
   * end an utterance that has not made a sound yet.
   */
  private isAwaitingAudio = false;

  /**
   * When the audio forwarded so far finishes playing, on the session clock, by its length.
   *
   * An estimate, since the carrier's buffer is not visible: audio is assumed to start the
   * moment it is written, and synthesis usually runs ahead of playback. Good enough to tell
   * "the agent is mid-sentence" from "it is on its last word", which the mark echo cannot,
   * since it only arrives once everything has played.
   */
  private playbackEndsAtMs = 0;

  /** When audio was last written to the caller, on the session clock, or -1 before any. */
  private lastAudioSentAtMs = -1;

  /** Characters sent to the synthesizer this call, which is what voices bill by. */
  private synthesizedCharacters = 0;

  /**
   * When a turn's first synthesised audio arrived and when it reached the caller.
   *
   * Recorded by the synthesis pump, which is the only place that sees audio, and read when
   * the turn is recorded. Keyed by generation so the greeting's audio, or an abandoned
   * turn's, is never credited to the turn that follows it.
   */
  private firstAudio: {
    readonly generation: number;
    readonly receivedAtMs: number;
    readonly sentAtMs: number;
  } | null = null;

  private readonly firstAudioWaiters = new Set<FirstAudioWaiter>();

  constructor(params: AgentVoiceParams) {
    this.params = params;
  }

  /** Hands over the opened synthesizer session and starts forwarding what it produces. */
  start(synthesizer: SynthesizerSession): void {
    this.synthesizer = synthesizer;
    void this.pump();
  }

  /**
   * Speaks with `next` from now on, as when the caller switched language and the voice
   * was opened again in theirs.
   *
   * The session it replaces finishes the line it was given first, such as "sure, let's
   * speak English", rather than being cut off mid-word, and is closed once it has.
   */
  replace(next: SynthesizerSession): void {
    const previous = this.synthesizer;
    const wasSynthesizing = this.isSynthesizing;
    this.synthesizer = next;
    this.isSynthesizing = false;
    void this.pump();
    if (previous === null) return;
    if (!wasSynthesizing) {
      void this.params.safely("close the replaced synthesizer", () => previous.close());
      return;
    }
    // One left over from a switch moments ago is closed now, to make room.
    void this.retire();
    this.retiring = previous;
  }

  /** Closes a session `replace` left finishing its line, if there is one. */
  private async retire(): Promise<void> {
    const retiring = this.retiring;
    this.retiring = null;
    if (retiring === null) return;
    await this.params.safely("close the replaced synthesizer", () => retiring.close());
  }

  /** Starts a new turn, invalidating anything still in flight from the last one. */
  beginTurn(): VoiceTurn {
    this.turn.controller.abort();
    const generation = this.turn.generation + 1;
    const controller = new AbortController();
    this.turn = { generation, controller };
    this.wakeFirstAudioWaiters();
    return {
      generation,
      signal: controller.signal,
      isStale: () => this.turn.generation !== generation,
      startSpeaking: () => {
        this.beginSpeaking("speaking");
      },
      speak: (text) => {
        this.synthesizedCharacters += text.length;
        this.isSynthesizing = true;
        return this.params.safely("send text to the synthesizer", async () => {
          await this.synthesizer?.speak(text);
        });
      },
      finish: () =>
        this.params.safely("flush the synthesizer", async () => {
          await this.synthesizer?.flush();
        }),
      withFirstAudio: (marks) => this.withFirstAudio(marks, generation),
      awaitFirstAudio: async (marks, timeoutMs) => {
        await this.firstAudioOf(generation, timeoutMs);
        return this.withFirstAudio(marks, generation);
      },
    };
  }

  /** Resolves once `generation`'s first audio is forwarded, it is abandoned, or time runs out. */
  private firstAudioOf(generation: number, timeoutMs: number): Promise<void> {
    if (this.firstAudio?.generation === generation || this.turn.generation !== generation) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const waiter: FirstAudioWaiter = {
        generation,
        // Removed whichever way it settles, so a waiter that timed out is not kept.
        settle: () => {
          clearTimeout(timer);
          this.firstAudioWaiters.delete(waiter);
          resolve();
        },
      };
      timer = setTimeout(waiter.settle, timeoutMs);
      this.firstAudioWaiters.add(waiter);
    });
  }

  /** Wakes the waiters for `generation`, or for every turn but the current one when omitted. */
  private wakeFirstAudioWaiters(generation?: number): void {
    for (const waiter of this.firstAudioWaiters) {
      const matches =
        generation === undefined
          ? waiter.generation !== this.turn.generation
          : waiter.generation === generation;
      if (matches) waiter.settle();
    }
  }

  /**
   * Speaks a fixed line, outside a model turn.
   *
   * Used for the greeting, the are-you-there prompt, farewells, and `preCallMessage`. Goes
   * through the same synthesizer session so a barge-in cancels it identically.
   */
  async say(text: string, kind: UtteranceKind): Promise<void> {
    if (text.trim() === "" || this.synthesizer === null) return;

    this.synthesizedCharacters += text.length;
    this.isSynthesizing = true;
    this.beginSpeaking(kind);
    await this.params.safely("speak", async () => {
      await this.synthesizer?.speak(text);
      await this.synthesizer?.flush();
    });
  }

  /**
   * Plays audio synthesised ahead of time, such as a greeting made while the phone rang.
   *
   * Treated exactly like a fixed line: the agent is audible until the carrier echoes the
   * mark written behind the last chunk, and an interruption stops forwarding and clears
   * what the carrier has queued. Needs no synthesizer session, which is the point: it can
   * play before the voice provider's connection has opened.
   */
  async playPrepared(chunks: AsyncIterable<AudioChunk>, kind: UtteranceKind): Promise<void> {
    this.beginSpeaking(kind);
    const generation = this.turn.generation;
    for await (const chunk of chunks) {
      if (!this.isForwarding || this.turn.generation !== generation || this.params.isCallOver()) {
        return;
      }
      this.drainMark = null;
      this.isAwaitingAudio = false;
      await this.forward(chunk);
    }
    if (!this.isForwarding || this.turn.generation !== generation) return;
    this.markSequence += 1;
    const name = `utterance-${this.markSequence}`;
    this.drainMark = name;
    await this.params.safely("mark the end of an utterance", () => this.params.media.mark(name));
  }

  /**
   * Folds one transcriber event into barge-in, and interrupts the agent if it says to.
   *
   * The reducer state, the generation bump and `stop_forwarding` all happen before the
   * first await, so a caller that does not await this still sees them take effect at once.
   */
  async hearCaller(event: CallerSpeech): Promise<void> {
    // Caller-audio time, not the session clock; see the note on `BargeInEvent`.
    const atMs = event.timestampMs;

    const decision = reduceBargeIn(
      this.params.bargeIn,
      this.bargeIn,
      event.type === "speech_started"
        ? { type: "speech_started", atMs }
        : event.type === "partial"
          ? { type: "partial", text: event.text, atMs }
          : event.type === "final"
            ? { type: "final", text: event.text, atMs }
            : // A `turn_end` is not a barge-in signal: it means the caller *stopped*. Fed
              // through as a no-op event so the reducer stays the only thing that decides.
              { type: "partial", text: "", atMs },
    );

    this.bargeIn = decision.state;
    if (!decision.interrupted) return;

    log.debug("The caller interrupted the agent.", { callId: this.params.callId });
    await this.interrupt(decision.effects);
  }

  /**
   * The caller finished a turn. Stops the agent if it is still audible, so the answer is
   * not queued behind the rest of the previous reply.
   *
   * Needed beside `hearCaller` because an utterance shorter than `interruptionWordCount`
   * never interrupts there, yet endpointing still ends the caller's turn on it.
   */
  async yieldToCaller(atMs: number): Promise<void> {
    const decision = reduceBargeIn(this.params.bargeIn, this.bargeIn, {
      type: "caller_turn",
      atMs,
    });
    this.bargeIn = decision.state;
    if (!decision.interrupted) return;

    log.debug("The caller took a turn while the agent was talking.", {
      callId: this.params.callId,
    });
    await this.interrupt(decision.effects);
  }

  /** The carrier echoed a mark: the caller has heard everything queued before it. */
  markReached(name: string): void {
    log.debug("The caller finished hearing queued audio.", {
      callId: this.params.callId,
      mark: name,
    });
    if (name !== this.drainMark || this.isAwaitingAudio) return;
    this.drainMark = null;
    this.endSpeaking();
    this.params.onFinishedSpeaking?.();
  }

  /** Whether any audio has been written to the caller at or after `atMs`. */
  hasSpokenSince(atMs: number): boolean {
    return this.lastAudioSentAtMs >= atMs;
  }

  /** Whether the greeting is still playing to the caller. */
  isGreeting(): boolean {
    return this.bargeIn.phase === "welcome";
  }

  /** Whether the caller may still hear the agent: its newest audio has not been echoed. */
  isAudible(): boolean {
    return this.bargeIn.phase !== "idle";
  }

  /**
   * Roughly how much of what the agent queued the caller has still to hear, or 0 once it
   * has all played. See `playbackEndsAtMs`.
   */
  remainingPlaybackMs(): number {
    if (this.bargeIn.phase === "idle") return 0;
    return Math.max(0, this.playbackEndsAtMs - this.params.now());
  }

  /** How long the interruption backoff holds the agent before it may speak again. */
  speakDelayMs(): number {
    return speakDelayMs(this.bargeIn, this.params.now());
  }

  /** Interruptions this call, for `userInterruptedAgent`. */
  interruptionCount(): number {
    return this.bargeIn.interruptionCount;
  }

  /**
   * Characters sent to the synthesizer this call. A greeting synthesised ahead of time is
   * counted by whoever prepared it, since it never passes through here as text.
   */
  charactersSynthesized(): number {
    return this.synthesizedCharacters;
  }

  /** Aborts the current turn and closes the synthesizer. */
  async close(): Promise<void> {
    this.turn.controller.abort();
    for (const waiter of this.firstAudioWaiters) waiter.settle();
    await this.retire();
    await this.params.safely("close the synthesizer", async () => {
      await this.synthesizer?.close();
    });
  }

  /**
   * Applies barge-in effects in the order the reducer returned them.
   *
   * The order is load-bearing and explained in `barge-in.ts`. This method must not reorder
   * them, batch them, or run them concurrently — `Promise.all` here would let a queued
   * audio write land after the clear.
   */
  private async interrupt(effects: readonly BargeInEffect[]): Promise<void> {
    // The generation bump happens first and synchronously, before any await. That is what
    // stops a synthesis chunk already in flight from being written to the caller after the
    // interruption: every write checks its generation.
    this.abandonTurn();
    // The interruption already set the phase to idle, and the clear below flushes every
    // pending mark back. Forgetting them here means those echoes change nothing.
    this.drainMark = null;
    this.isAwaitingAudio = false;
    this.playbackEndsAtMs = this.params.now();
    this.params.onInterrupted?.();
    // A replaced voice still finishing its line would otherwise go on producing audio
    // that the next utterance, once it turns forwarding back on, would play.
    void this.retire();

    for (const effect of effects) {
      switch (effect) {
        case "stop_forwarding":
          this.isForwarding = false;
          break;

        case "clear_playback":
          // eslint-disable-next-line no-await-in-loop -- the sequence *is* the semantics
          await this.params.safely("clear buffered audio", () => this.params.media.clear());
          break;

        case "cancel_synthesis":
          // eslint-disable-next-line no-await-in-loop -- see above
          await this.params.safely("cancel synthesis", async () => {
            await this.synthesizer?.cancel();
          });
          break;
      }
    }
  }

  /**
   * Abandons the current turn.
   *
   * Bumps the generation *before* aborting, and both synchronously. An `AbortSignal` stops
   * new work but cannot un-schedule an already-resolved microtask, so the generation check
   * is what actually prevents a stale chunk reaching the caller.
   */
  private abandonTurn(): void {
    const controller = this.turn.controller;
    this.turn = { generation: this.turn.generation + 1, controller: new AbortController() };
    controller.abort();
    // An abandoned turn's audio is never forwarded, so nothing would wake its waiters.
    this.wakeFirstAudioWaiters();
  }

  private beginSpeaking(kind: UtteranceKind): void {
    if (this.bargeIn.phase === "idle") this.params.onAgentStarted(kind);
    this.isForwarding = true;
    this.isAwaitingAudio = true;
    const decision = reduceBargeIn(this.params.bargeIn, this.bargeIn, {
      type: kind === "welcome" ? "welcome_started" : "agent_started",
      atMs: this.params.now(),
    });
    this.bargeIn = decision.state;
  }

  private endSpeaking(): void {
    const decision = reduceBargeIn(this.params.bargeIn, this.bargeIn, {
      type: "agent_stopped",
      atMs: this.params.now(),
    });
    this.bargeIn = decision.state;
  }

  /**
   * Adds the synthesis pump's first-audio instants for this turn, when it has seen any.
   *
   * Absent when the turn ends before its first chunk is forwarded, which leaves the latency
   * incomplete and therefore unrecorded rather than wrong.
   */
  private withFirstAudio(marks: LatencyMarks, generation: number): LatencyMarks {
    const firstAudio = this.firstAudio;
    if (firstAudio?.generation !== generation) return marks;
    return mark(
      mark(marks, "firstAudioAtMs", firstAudio.receivedAtMs),
      "firstAudioSentAtMs",
      firstAudio.sentAtMs,
    );
  }

  /** Writes one chunk to the caller, and counts its length into `playbackEndsAtMs`. */
  private async forward(chunk: AudioChunk): Promise<void> {
    const audio = toAudioProfile(chunk, this.params.mediaAudio);
    const lengthMs = durationMsForBytes(audio.data.byteLength, audio.encoding, audio.sampleRate);
    this.playbackEndsAtMs = Math.max(this.params.now(), this.playbackEndsAtMs) + lengthMs;
    this.lastAudioSentAtMs = this.params.now();
    await this.params.safely("write audio to the caller", () =>
      this.params.media.writeAudio(audio),
    );
  }

  /**
   * Consumes synthesised audio and forwards it to the caller.
   *
   * The forwarding check is what makes barge-in audible rather than theoretical: a chunk
   * that arrives after the interruption is dropped here rather than written into a buffer
   * that was just cleared.
   */
  private async pump(): Promise<void> {
    const synthesizer = this.synthesizer;
    if (synthesizer === null) return;

    try {
      for await (const event of synthesizer.events) {
        if (this.params.isCallOver()) break;

        if (event.type === "error") {
          logError("The synthesizer reported an error.", event.error, {
            callId: this.params.callId,
          });
          continue;
        }

        if (event.type === "done") {
          // A marker behind the audio just queued, so `mark_reached` tells us when the
          // caller has actually heard it. Named before it is sent, because a carrier echoes
          // a mark at once when nothing is queued.
          this.markSequence += 1;
          const name = `utterance-${this.markSequence}`;
          this.drainMark = name;
          await this.params.safely("mark the end of an utterance", () =>
            this.params.media.mark(name),
          );
          if (synthesizer === this.synthesizer) this.isSynthesizing = false;
          if (synthesizer === this.retiring) {
            await this.retire();
            break;
          }
          continue;
        }

        if (!this.isForwarding) continue;

        // Before the write is awaited: an echo that arrives during the write is for audio
        // queued ahead of this chunk, and must not end the utterance this chunk belongs to.
        this.drainMark = null;
        this.isAwaitingAudio = false;

        const generation = this.turn.generation;
        const receivedAtMs = this.params.now();
        await this.forward(event.chunk);
        if (this.firstAudio?.generation !== generation) {
          this.firstAudio = { generation, receivedAtMs, sentAtMs: this.params.now() };
          this.wakeFirstAudioWaiters(generation);
        }
      }
    } catch (cause) {
      logError(
        "The synthesizer stream failed.",
        appError("provider_error", "The synthesizer stream ended unexpectedly.", {
          details: { callId: this.params.callId },
          retryable: false,
          cause,
        }),
      );
    }
  }
}
