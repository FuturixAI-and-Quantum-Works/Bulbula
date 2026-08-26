import { appError, ok, type AudioEncoding, type Result, type SynthesizerConfig } from "@voxai/core";
import { convertAudio } from "../audio";
import { requireCredential } from "../http";
import { streamStatusError } from "../sse";
import type {
  Credentials,
  SynthesisEvent,
  SynthesizerAdapter,
  SynthesizerSession,
  Voice,
} from "../types";

/**
 * OpenAI text-to-speech.
 *
 * ## Why this adapter looks nothing like the other two
 *
 * OpenAI has no streaming-input TTS socket. `/v1/audio/speech` is a one-shot HTTP
 * request: you send a whole utterance and read the audio back as it generates. So
 * there is no persistent session to hold, and the session object here buffers text
 * until `flush` and then issues one request per utterance.
 *
 * That has a real cost worth being explicit about: the request cannot start until
 * the utterance is complete, so OpenAI's time-to-first-audio is bounded below by
 * the LLM finishing its sentence, where ElevenLabs and Cartesia begin speaking
 * while the model is still generating. On a phone call that difference is audible.
 * This adapter exists for workspaces that only have an OpenAI key.
 *
 * ## It also cannot produce telephony audio
 *
 * OpenAI's `pcm` is fixed at 24kHz and it has no μ-law format at all, so this is
 * the only TTS adapter that transcodes on the way out. `convertAudio` handles it,
 * and the sample-boundary bookkeeping below is what keeps that transcode correct
 * across chunk boundaries.
 */

const PROVIDER_ID = "openai";
const SPEECH_URL = "https://api.openai.com/v1/audio/speech";

/** OpenAI's `pcm` output is fixed at this rate; there is no parameter to change it. */
const OPENAI_SAMPLE_RATE = 24_000;

/**
 * The built-in voices, since OpenAI has no voices endpoint.
 *
 * Hardcoded because there is nothing to call. `gpt-4o-mini-tts` serves all of them;
 * the older `tts-1` models serve the first nine. Listing the full set rather than
 * branching on the model, because the picker is shown before a model is chosen and
 * an unavailable voice fails loudly on the first call.
 */
const VOICES: readonly Voice[] = [
  { id: "alloy", name: "Alloy", gender: "neutral" },
  { id: "ash", name: "Ash", gender: "male" },
  { id: "ballad", name: "Ballad", gender: "male" },
  { id: "coral", name: "Coral", gender: "female" },
  { id: "echo", name: "Echo", gender: "male" },
  { id: "fable", name: "Fable", gender: "neutral" },
  { id: "nova", name: "Nova", gender: "female" },
  { id: "onyx", name: "Onyx", gender: "male" },
  { id: "sage", name: "Sage", gender: "female" },
  { id: "shimmer", name: "Shimmer", gender: "female" },
  { id: "verse", name: "Verse", gender: "male" },
  { id: "marin", name: "Marin", gender: "female" },
  { id: "cedar", name: "Cedar", gender: "male" },
];

/** Whether a model accepts the `instructions` field. The older models 400 on it. */
export function supportsInstructions(model: string): boolean {
  return model !== "tts-1" && model !== "tts-1-hd";
}

type SpeechRequest = {
  model: string;
  input: string;
  voice: string;
  response_format: "pcm";
  speed?: number;
  instructions?: string;
};

export function buildSpeechRequest(params: {
  readonly config: SynthesizerConfig;
  readonly text: string;
}): string {
  const { config } = params;
  const body: SpeechRequest = {
    model: config.model,
    input: params.text,
    voice: config.voiceId,
    // Raw headerless little-endian 16-bit at 24kHz. Chosen over `wav` because a
    // WAV header injected into a phone stream is audible as a click and puts every
    // subsequent sample out of alignment.
    response_format: "pcm",
  };

  if (config.speed !== 1) {
    // OpenAI accepts 0.25–4, wider than our own 0.5–2, so no clamping is needed.
    body.speed = config.speed;
  }

  // The nearest thing OpenAI has to the expressive controls the other providers
  // expose. Only sent when the config actually asks for something, and only to a
  // model that accepts the field.
  if (supportsInstructions(config.model)) {
    const instructions = describeDelivery(config);
    if (instructions !== undefined) body.instructions = instructions;
  }

  return JSON.stringify(body);
}

/**
 * Turns the numeric voice controls into the prose `instructions` OpenAI takes.
 *
 * OpenAI has no `stability` or `styleExaggeration` parameter, so the only way to
 * honour those fields at all is to describe them. Approximate by construction —
 * which is why it is confined to this one function rather than spread through the
 * adapter.
 */
export function describeDelivery(config: SynthesizerConfig): string | undefined {
  const notes: string[] = [];

  if (config.styleExaggeration !== undefined && config.styleExaggeration > 0.6) {
    notes.push("Speak expressively, with clear emotional colour.");
  }
  if (config.stability !== undefined && config.stability > 0.7) {
    notes.push("Keep the delivery even and consistent.");
  }
  // Always worth saying on a phone call, where the line is narrowband and the
  // listener has no visual cues.
  if (notes.length > 0) {
    notes.push("This is a phone call, so speak clearly and naturally.");
    return notes.join(" ");
  }
  return undefined;
}

// ------------------------------------------------------- sample-safe chunking

/**
 * Holds a trailing odd byte between reads.
 *
 * A chunked HTTP body can split a 16-bit sample across two reads. Transcoding a
 * buffer with an odd length silently drops that half-sample and shifts every
 * subsequent sample by one byte, which turns the rest of the utterance into noise
 * that still plays. So the odd byte is carried forward to join its other half.
 */
export type SampleBuffer = { leftover: Uint8Array };

export function createSampleBuffer(): SampleBuffer {
  return { leftover: new Uint8Array(0) };
}

/**
 * Joins a read with any held byte and returns only whole samples.
 *
 * The remainder is retained for the next call.
 */
export function takeWholeSamples(buffer: SampleBuffer, chunk: Uint8Array): Uint8Array {
  const joined =
    buffer.leftover.length === 0
      ? chunk
      : (() => {
          const merged = new Uint8Array(buffer.leftover.length + chunk.length);
          merged.set(buffer.leftover, 0);
          merged.set(chunk, buffer.leftover.length);
          return merged;
        })();

  const wholeBytes = joined.length - (joined.length % 2);
  buffer.leftover = joined.subarray(wholeBytes);
  return joined.subarray(0, wholeBytes);
}

// ------------------------------------------------------------------ session

export const openAiSynthesizerAdapter: SynthesizerAdapter = {
  providerId: PROVIDER_ID,

  async open(params: {
    readonly config: SynthesizerConfig;
    readonly credentials: Credentials;
    readonly encoding: AudioEncoding;
    readonly sampleRate: number;
    readonly signal: AbortSignal;
  }): Promise<Result<SynthesizerSession>> {
    const apiKey = requireCredential(params.credentials, PROVIDER_ID, "apiKey");
    if (!apiKey.ok) return apiKey;

    /** Text queued since the last flush. One request is issued per utterance. */
    let pending = "";
    /**
     * Aborts the in-flight request on barge-in.
     *
     * Its own controller rather than the call's signal, because a cancel must stop
     * this utterance without ending the session — the next turn reuses it.
     */
    let utterance: AbortController | undefined;

    /** Events are pushed here by `flush` and pulled by the engine. */
    const queue: SynthesisEvent[] = [];
    let wake: (() => void) | null = null;
    let closed = false;

    const emit = (event: SynthesisEvent): void => {
      queue.push(event);
      const resolve = wake;
      wake = null;
      resolve?.();
    };

    const finish = (): void => {
      closed = true;
      const resolve = wake;
      wake = null;
      resolve?.();
    };

    params.signal.addEventListener(
      "abort",
      () => {
        utterance?.abort();
        finish();
      },
      { once: true },
    );

    /** Issues one request and pushes its audio as it arrives. */
    const synthesise = async (text: string): Promise<void> => {
      const controller = new AbortController();
      utterance = controller;

      // Both signals: a barge-in on this utterance, and the call ending.
      const signal = AbortSignal.any([controller.signal, params.signal]);

      let response: Response;
      try {
        response = await fetch(SPEECH_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey.value}`,
          },
          body: buildSpeechRequest({ config: params.config, text }),
          signal,
        });
      } catch (cause) {
        // A cancel lands here and is not a failure: the utterance was abandoned on
        // purpose, so nothing is reported.
        if (signal.aborted) return;
        emit({
          type: "error",
          error: appError("provider_error", "Could not reach OpenAI to synthesise speech.", {
            details: { provider: PROVIDER_ID },
            retryable: true,
            cause,
          }),
        });
        return;
      }

      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        emit({ type: "error", error: streamStatusError(PROVIDER_ID, response.status, detail) });
        return;
      }

      if (response.body === null) {
        emit({
          type: "error",
          error: appError("provider_error", "OpenAI returned no audio for the request.", {
            details: { provider: PROVIDER_ID },
            retryable: true,
          }),
        });
        return;
      }

      const reader = response.body.getReader();
      const samples = createSampleBuffer();

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (signal.aborted) return;

          const whole = takeWholeSamples(samples, value);
          if (whole.length === 0) continue;

          emit({
            type: "audio",
            chunk: {
              // The transcode this provider forces on us: 24kHz linear16 down to
              // whatever the telephony leg negotiated, which for Twilio is 8kHz
              // μ-law.
              data: convertAudio({
                data: whole,
                from: { encoding: "linear16", sampleRate: OPENAI_SAMPLE_RATE },
                to: { encoding: params.encoding, sampleRate: params.sampleRate },
              }),
              encoding: params.encoding,
              sampleRate: params.sampleRate,
              timestampMs: 0,
            },
          });
        }
      } finally {
        reader.releaseLock();
      }

      if (!signal.aborted) {
        emit({ type: "done", characterCount: text.length });
      }
    };

    async function* events(): AsyncIterable<SynthesisEvent> {
      while (true) {
        const next = queue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (closed) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    }

    return ok({
      async speak(text: string): Promise<void> {
        // Buffered rather than sent: OpenAI takes a whole utterance per request, and
        // issuing one per fragment would produce a sentence spoken as a series of
        // disconnected words with a restarted prosody on each.
        pending += text;
      },

      async flush(): Promise<void> {
        const text = pending.trim();
        pending = "";
        if (text === "") return;
        // Awaited, so the caller's `flush` resolves once the utterance is fully
        // streamed. The engine reads `events` concurrently, so audio still reaches
        // the caller as it arrives rather than at the end.
        await synthesise(text);
      },

      async cancel(): Promise<void> {
        pending = "";
        utterance?.abort();
        utterance = undefined;
        // Anything already queued belongs to the abandoned utterance and must not
        // reach the caller after they interrupted.
        queue.length = 0;
      },

      events: events(),

      async close(): Promise<void> {
        utterance?.abort();
        finish();
      },
    });
  },

  async listVoices(): Promise<Result<readonly Voice[]>> {
    // No network call: OpenAI has no voices endpoint, and the set is fixed per
    // model release.
    return ok(VOICES);
  },
};
