import { ok, type AudioEncoding } from "@voxai/core";
import {
  convertAudio,
  durationMsForBytes,
  type LlmAdapter,
  type LlmEvent,
  type SynthesisEvent,
  type SynthesizerAdapter,
  type TranscriberAdapter,
  type TranscriptEvent,
} from "@voxai/providers";
import type { CallProviders } from "./providers.js";

/**
 * Providers that need no keys, for running a whole call locally under `ENGINE_STUB_PROVIDERS`.
 *
 * Each one exercises the same session paths a real provider does, so a browser test call
 * against them shows the pipeline working end to end: speech onset arms barge-in, partials
 * interrupt the agent, a final plus `turn_end` ends the caller's turn, the model streams, and
 * the voice produces audio the browser can meter and the session can cancel.
 *
 * Deliberately absent from the provider catalogue and the adapter registries. A stub that a
 * workspace could select would answer real callers with a tone.
 */

/** An async queue: producers push, one consumer iterates, `end` finishes the iteration. */
class Channel<T> implements AsyncIterable<T> {
  private readonly buffered: T[] = [];
  private waiting: ((result: IteratorResult<T>) => void) | null = null;
  private isEnded = false;

  push(value: T): void {
    if (this.isEnded) return;
    const waiting = this.waiting;
    if (waiting !== null) {
      this.waiting = null;
      waiting({ value, done: false });
      return;
    }
    this.buffered.push(value);
  }

  end(): void {
    this.isEnded = true;
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const value = this.buffered.shift();
        if (value !== undefined) return Promise.resolve({ value, done: false });
        if (this.isEnded) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
    };
  }
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// ---------------------------------------------------------------- transcriber

/**
 * RMS over full scale above which a frame counts as speech. A laptop microphone in a quiet
 * room sits well under 1%; ordinary speech is several times this.
 */
const SPEECH_LEVEL = 0.02;
/** Unbroken quiet that ends an utterance. */
const END_OF_SPEECH_MS = 500;
/** How often, in milliseconds of speech, a partial is reported. */
const PARTIAL_EVERY_MS = 100;

/** Root mean square of little-endian linear16 samples, as a fraction of full scale. */
function rmsLevel(linear16: Uint8Array): number {
  const view = new DataView(linear16.buffer, linear16.byteOffset, linear16.byteLength);
  const samples = Math.floor(linear16.byteLength / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples; index += 1) {
    const sample = view.getInt16(index * 2, true) / 32768;
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples);
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

/**
 * An energy detector that reports how long the caller spoke.
 *
 * Durations come from the audio rather than the wall clock, so the same audio always yields
 * the same transcript however fast it arrives. Event timestamps are wall-clock milliseconds
 * since open, as a real provider's are.
 */
export const stubTranscriber: TranscriberAdapter = {
  providerId: "stub",
  open: async ({ signal }) => {
    const openedAtMs = Date.now();
    const events = new Channel<TranscriptEvent>();
    const now = () => Date.now() - openedAtMs;

    let isSpeaking = false;
    let speechMs = 0;
    let quietMs = 0;
    let partialsSent = 0;

    const endUtterance = () => {
      events.push({
        type: "final",
        text: `I spoke for ${seconds(speechMs)} seconds.`,
        timestampMs: now(),
        audioDurationMs: speechMs,
      });
      events.push({ type: "turn_end", timestampMs: now() });
      isSpeaking = false;
    };

    signal.addEventListener("abort", () => events.end(), { once: true });

    return ok({
      events,
      write: async (chunk) => {
        const linear16 = convertAudio({
          data: chunk.data,
          from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
          to: { encoding: "linear16", sampleRate: chunk.sampleRate },
        });
        const chunkMs = durationMsForBytes(linear16.byteLength, "linear16", chunk.sampleRate);

        if (rmsLevel(linear16) >= SPEECH_LEVEL) {
          if (!isSpeaking) {
            isSpeaking = true;
            speechMs = 0;
            partialsSent = 0;
            events.push({ type: "speech_started", timestampMs: now() });
          }
          // A pause inside an utterance is part of it, so the quiet run is folded back in.
          speechMs += quietMs + chunkMs;
          quietMs = 0;
          if (Math.floor(speechMs / PARTIAL_EVERY_MS) > partialsSent) {
            partialsSent = Math.floor(speechMs / PARTIAL_EVERY_MS);
            events.push({
              type: "partial",
              text: `Speaking… ${seconds(speechMs)}s`,
              timestampMs: now(),
            });
          }
          return;
        }

        if (!isSpeaking) return;
        quietMs += chunkMs;
        if (quietMs >= END_OF_SPEECH_MS) {
          quietMs = 0;
          endUtterance();
        }
      },
      finish: async () => {
        if (isSpeaking) endUtterance();
        events.end();
      },
      close: async () => {
        events.end();
      },
    });
  },
};

// ---------------------------------------------------------------------- model

/** Delay between streamed words, about a fast hosted model's token rate. */
const WORD_DELAY_MS = 40;

/** Echoes the caller's last turn back, one word at a time. */
export const stubLlm: LlmAdapter = {
  providerId: "stub",
  generate: async function* ({ messages, signal }): AsyncIterable<LlmEvent> {
    const heard = messages.findLast((message) => message.role === "user")?.content ?? "";
    const reply = `This is the stub model. You said: "${heard}"`;

    for (const [index, word] of reply.split(" ").entries()) {
      // eslint-disable-next-line no-await-in-loop -- the words are a timed stream
      await pause(WORD_DELAY_MS, signal);
      if (signal.aborted) return;
      yield { type: "text_delta", text: index === 0 ? word : ` ${word}` };
    }
    yield { type: "done", reason: "stop" };
  },
};

// ---------------------------------------------------------------------- voice

const CHUNK_MS = 20;
const MS_PER_WORD = 70;
const TONE_HZ = 220;
/** Peak amplitude as a fraction of full scale: audible, never harsh. */
const TONE_PEAK = 0.15;

/**
 * One chunk of a tone whose loudness rises and falls once per word, so an audio meter on
 * the other end visibly moves with the "speech".
 */
function toneChunk(params: {
  readonly startSample: number;
  readonly samples: number;
  readonly sampleRate: number;
  readonly encoding: AudioEncoding;
}): Uint8Array {
  const { startSample, samples, sampleRate } = params;
  const samplesPerWord = (sampleRate * MS_PER_WORD) / 1000;
  const linear16 = new Uint8Array(samples * 2);
  const view = new DataView(linear16.buffer);

  for (let index = 0; index < samples; index += 1) {
    const position = startSample + index;
    const envelope = Math.sin(Math.PI * ((position % samplesPerWord) / samplesPerWord));
    const value = Math.sin((2 * Math.PI * TONE_HZ * position) / sampleRate);
    view.setInt16(index * 2, Math.round(value * envelope * TONE_PEAK * 32767), true);
  }

  return convertAudio({
    data: linear16,
    from: { encoding: "linear16", sampleRate },
    to: { encoding: params.encoding, sampleRate },
  });
}

type SynthesisJob =
  | { readonly kind: "speak"; readonly text: string }
  | { readonly kind: "flush"; readonly characterCount: number };

/**
 * Speaks each `speak` as a tone, about 70ms per word, in real-time 20ms chunks.
 *
 * Paced rather than emitted at once so `cancel` has audio in flight to stop, which is the
 * barge-in path this exists to exercise.
 */
export const stubSynthesizer: SynthesizerAdapter = {
  providerId: "stub",
  listVoices: async () => ok([{ id: "tone", name: "Tone" }]),
  open: async ({ encoding, sampleRate, signal }) => {
    const events = new Channel<SynthesisEvent>();
    const jobs: SynthesisJob[] = [];
    let pendingCharacters = 0;
    /** Bumped by `cancel`, so a job already running notices it was abandoned. */
    let epoch = 0;
    let isRunning = false;
    let isClosed = false;

    const close = () => {
      isClosed = true;
      jobs.length = 0;
      events.end();
    };
    signal.addEventListener("abort", close, { once: true });

    const speakJob = async (text: string, jobEpoch: number) => {
      const words = text.split(/\s+/).filter((word) => word !== "").length;
      const totalSamples = Math.round((sampleRate * words * MS_PER_WORD) / 1000);
      const chunkSamples = Math.round((sampleRate * CHUNK_MS) / 1000);

      for (let start = 0; start < totalSamples; start += chunkSamples) {
        if (isClosed || epoch !== jobEpoch) return;
        events.push({
          type: "audio",
          chunk: {
            data: toneChunk({
              startSample: start,
              samples: Math.min(chunkSamples, totalSamples - start),
              sampleRate,
              encoding,
            }),
            encoding,
            sampleRate,
            timestampMs: 0,
          },
        });
        // eslint-disable-next-line no-await-in-loop -- chunks are paced in real time
        await pause(CHUNK_MS, signal);
      }
    };

    const drain = async () => {
      if (isRunning) return;
      isRunning = true;
      for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) {
        if (job.kind === "speak") {
          // eslint-disable-next-line no-await-in-loop -- jobs play in order
          await speakJob(job.text, epoch);
        } else {
          events.push({ type: "done", characterCount: job.characterCount });
        }
      }
      isRunning = false;
    };

    return ok({
      events,
      speak: async (text) => {
        if (isClosed) return;
        pendingCharacters += text.length;
        jobs.push({ kind: "speak", text });
        void drain();
      },
      flush: async () => {
        if (isClosed) return;
        jobs.push({ kind: "flush", characterCount: pendingCharacters });
        pendingCharacters = 0;
        void drain();
      },
      cancel: async () => {
        epoch += 1;
        jobs.length = 0;
        pendingCharacters = 0;
      },
      close: async () => {
        close();
      },
    });
  },
};

/** The three stubs in the shape `runSession` takes. Stubs hold no credentials. */
export const stubProviders: CallProviders = {
  transcriber: { adapter: stubTranscriber, credentials: {} },
  llm: { adapter: stubLlm, credentials: {} },
  synthesizer: { adapter: stubSynthesizer, credentials: {} },
};
