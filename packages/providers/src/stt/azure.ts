import { ok, type AudioEncoding, type Result, type TranscriberConfig } from "@voxai/core";
import { convertAudio } from "../audio";
import {
  PROVIDER_ID,
  TICKS_PER_MS,
  azureCredentials,
  azureError,
  azureLocale,
  azureSpeechSdk,
  type AzureRecognitionLanguage,
  type AzureRecognizerEvent,
  type AzureSpeechSdk,
} from "../azure-speech";
import type {
  AudioChunk,
  Credentials,
  TranscriberAdapter,
  TranscriberSession,
  TranscriptEvent,
} from "../types";
import { finalEvent, partialEvent } from "./events";

/**
 * Azure Speech continuous recognition, through the official SDK.
 *
 * The SDK's push stream takes PCM only, so telephony μ-law is decoded first. Audio
 * goes in at 16 kHz, the rate Microsoft documents for the push stream; whether 8 kHz
 * PCM works as well is an open question in `docs/design/provider-expansion.md`.
 *
 * Azure ends a phrase after a silence and reports it as `recognized`. It has no
 * end-of-turn model, so no `turn_end` is emitted and the engine's timer decides.
 */

/** The push stream's rate. Telephony audio is upsampled to it. */
export const RECOGNIZER_SAMPLE_RATE = 16_000;

/** Azure's continuous language identification takes at most this many candidates. */
const MAX_DETECTED_LANGUAGES = 10;

const DEFAULT_LANGUAGE = "en-US";

/**
 * Which language Azure listens for.
 *
 * A configured language plus hints becomes detection across all of them, since the
 * hints are the languages a caller may switch to. A tag with no Azure locale is left
 * out rather than failing the call.
 */
export function recognitionLanguage(config: TranscriberConfig): AzureRecognitionLanguage {
  const tags = [
    ...(config.language === undefined ? [] : [config.language]),
    ...config.languageHints,
  ];
  const candidates = [...new Set(tags.flatMap((tag) => azureLocale(tag) ?? []))].slice(
    0,
    MAX_DETECTED_LANGUAGES,
  );

  const [only] = candidates;
  if (only === undefined) return { kind: "fixed", language: DEFAULT_LANGUAGE };
  if (candidates.length === 1) return { kind: "fixed", language: only };
  return { kind: "detect", candidates };
}

function ticksToMs(ticks: number): number {
  return Math.round(ticks / TICKS_PER_MS);
}

/**
 * One recognizer event as a transcript event.
 *
 * Undefined for an empty transcript, which Azure sends for a phrase of noise, and for
 * the end of the session, which the session handles itself.
 */
export function transcriptEventFor(event: AzureRecognizerEvent): TranscriptEvent | undefined {
  switch (event.type) {
    case "recognizing":
      if (event.text === "") return undefined;
      return partialEvent({
        text: event.text,
        timestampMs: ticksToMs(event.offsetTicks + event.durationTicks),
        confidence: undefined,
      });
    case "recognized":
      if (event.text === "") return undefined;
      return finalEvent({
        text: event.text,
        timestampMs: ticksToMs(event.offsetTicks + event.durationTicks),
        audioDurationMs: ticksToMs(event.durationTicks),
        confidence: undefined,
        // The SDK reports "Unknown" when detection could not decide.
        language:
          event.language === undefined || event.language === "" || event.language === "Unknown"
            ? undefined
            : event.language,
      });
    case "speech_start":
      return { type: "speech_started", timestampMs: ticksToMs(event.offsetTicks) };
    case "canceled":
      return { type: "error", error: azureError(event.failure, event.details) };
    case "stopped":
      return undefined;
  }
}

/** The recognizer's input: 16 kHz linear16, whatever the telephony leg sends. */
export function recognizerAudio(chunk: AudioChunk): Uint8Array {
  return convertAudio({
    data: chunk.data,
    from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
    to: { encoding: "linear16", sampleRate: RECOGNIZER_SAMPLE_RATE },
  });
}

export function createAzureTranscriberAdapter(sdk: AzureSpeechSdk): TranscriberAdapter {
  return {
    providerId: PROVIDER_ID,

    async open(params: {
      readonly config: TranscriberConfig;
      readonly credentials: Credentials;
      readonly encoding: AudioEncoding;
      readonly sampleRate: number;
      readonly signal: AbortSignal;
    }): Promise<Result<TranscriberSession>> {
      const credentials = azureCredentials(params.credentials);
      if (!credentials.ok) return credentials;

      const queue: TranscriptEvent[] = [];
      let wake: (() => void) | null = null;
      let isEnded = false;

      const notify = () => {
        const resolve = wake;
        wake = null;
        resolve?.();
      };
      const end = () => {
        isEnded = true;
        notify();
      };

      const recognizer = sdk.createRecognizer({
        credentials: credentials.value,
        sampleRate: RECOGNIZER_SAMPLE_RATE,
        language: recognitionLanguage(params.config),
        segmentationSilenceMs: params.config.endpointingMs,
        phrases: params.config.keywords,
        onEvent(event) {
          if (isEnded) return;
          if (event.type === "stopped") {
            end();
            return;
          }
          const mapped = transcriptEventFor(event);
          if (mapped === undefined) return;
          queue.push(mapped);
          notify();
        },
      });

      const teardown = () => {
        recognizer.close();
        end();
      };
      params.signal.addEventListener("abort", teardown, { once: true });

      const started = await recognizer.start();
      if (!started.ok) {
        params.signal.removeEventListener("abort", teardown);
        teardown();
        return started;
      }

      async function* events(): AsyncIterable<TranscriptEvent> {
        while (true) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (isEnded) return;
          // Each pass waits for the next event; there is nothing to run in parallel.
          // oxlint-disable-next-line no-await-in-loop
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }

      return ok({
        async write(chunk: AudioChunk): Promise<void> {
          if (isEnded) return;
          recognizer.write(recognizerAudio(chunk));
        },

        async finish(): Promise<void> {
          if (isEnded) return;
          await recognizer.finish();
          // Stopping recognition ends the session, but an SDK that fails to say so
          // must not leave the engine waiting on the stream.
          end();
        },

        events: events(),

        async close(): Promise<void> {
          teardown();
        },
      });
    },
  };
}

export const azureTranscriberAdapter = createAzureTranscriberAdapter(azureSpeechSdk);
