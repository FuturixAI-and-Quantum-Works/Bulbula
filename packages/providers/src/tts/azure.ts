import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type LanguageTag,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { z } from "zod";
import { convertAudio } from "../audio";
import {
  PROVIDER_ID,
  azureCredentials,
  azureError,
  azureSpeechSdk,
  type AzureOutputFormat,
  type AzureSpeechSdk,
  type AzureSynthesizer,
} from "../azure-speech";
import { providerFetchJson, type ProviderRequest } from "../http";
import type {
  Credentials,
  SynthesisEvent,
  SynthesizerAdapter,
  SynthesizerSession,
  Voice,
} from "../types";
import { createSampleBuffer, takeWholeSamples } from "./openai";

/**
 * Azure Speech synthesis, through the official SDK.
 *
 * One SSML request per utterance, like `openai.ts`: `speak` buffers text and `flush`
 * synthesises it, so speech cannot start before the model finishes its sentence. The
 * SDK has a text-streaming request in preview, noted as an open question in
 * `docs/design/provider-expansion.md`.
 *
 * Azure emits raw μ-law at 8 kHz and PCM at the telephony rates, so on a phone leg
 * the audio passes through untouched.
 */

/** The format Azure is asked for, and what that format is, for converting from it. */
export type OutputFormatChoice = {
  readonly format: AzureOutputFormat;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
};

const PCM_FORMATS: ReadonlyMap<number, AzureOutputFormat> = new Map([
  [8000, "Raw8Khz16BitMonoPcm"],
  [16_000, "Raw16Khz16BitMonoPcm"],
  [24_000, "Raw24Khz16BitMonoPcm"],
]);

const FALLBACK_FORMAT: OutputFormatChoice = {
  format: "Raw16Khz16BitMonoPcm",
  encoding: "linear16",
  sampleRate: 16_000,
};

/** The Azure output format for a leg, or 16 kHz PCM to convert from when none matches. */
export function azureOutputFormat(encoding: AudioEncoding, sampleRate: number): OutputFormatChoice {
  if (encoding === "mulaw") {
    return sampleRate === 8000
      ? { format: "Raw8Khz8BitMonoMULaw", encoding, sampleRate }
      : FALLBACK_FORMAT;
  }
  const format = PCM_FORMATS.get(sampleRate);
  return format === undefined ? FALLBACK_FORMAT : { format, encoding, sampleRate };
}

const XML_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&apos;"],
]);

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => XML_ESCAPES.get(character) ?? character);
}

/** The locale an Azure voice name starts with: `hi-IN` for `hi-IN-SwaraNeural`. */
function voiceLocale(voiceId: string): string | undefined {
  return /^([a-z]{2,3}-[A-Z]{2})-/.exec(voiceId)?.[1];
}

/**
 * The SSML for one utterance.
 *
 * `xml:lang` is required by Azure. The agent's language comes first, then the locale
 * in the voice's name.
 */
export function buildSsml(params: {
  readonly text: string;
  readonly voiceId: string;
  readonly speed: number;
  readonly language: LanguageTag | undefined;
}): string {
  const language = params.language ?? voiceLocale(params.voiceId) ?? "en-US";
  // A multiplier of the voice's own rate, inside the 0.5–2 the config allows.
  const rate = Math.min(2, Math.max(0.5, params.speed));
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escapeXml(language)}">` +
    `<voice name="${escapeXml(params.voiceId)}">` +
    `<prosody rate="${rate}">${escapeXml(params.text)}</prosody>` +
    `</voice></speak>`
  );
}

// --------------------------------------------------------------- voice list

const voiceSchema = z.object({
  ShortName: z.string(),
  DisplayName: z.string(),
  LocalName: z.string().optional(),
  Locale: z.string(),
  SecondaryLocaleList: z.array(z.string()).optional(),
  Gender: z.string().optional(),
  VoiceType: z.string().optional(),
  Status: z.string().optional(),
});

const voicesResponseSchema = z.array(voiceSchema);

/** Azure's documented `Status` values for voices that can be used. */
const USABLE_STATUSES: ReadonlySet<string> = new Set(["GA", "Preview"]);

const GENDERS: ReadonlyMap<string, Voice["gender"]> = new Map([
  ["male", "male"],
  ["female", "female"],
  ["neutral", "neutral"],
]);

type VoiceDraft = { -readonly [Key in keyof Voice]: Voice[Key] };

/** Azure's voice list as voices, leaving out any that are not neural or are retired. */
export function mapAzureVoices(response: z.infer<typeof voicesResponseSchema>): readonly Voice[] {
  return response
    .filter(
      (voice) =>
        (voice.VoiceType === undefined || voice.VoiceType.startsWith("Neural")) &&
        (voice.Status === undefined || USABLE_STATUSES.has(voice.Status)),
    )
    .map((voice) => {
      const mapped: VoiceDraft = {
        id: voice.ShortName,
        name:
          voice.LocalName === undefined || voice.LocalName === voice.DisplayName
            ? voice.DisplayName
            : `${voice.DisplayName} (${voice.LocalName})`,
        languages: [voice.Locale, ...(voice.SecondaryLocaleList ?? [])],
      };
      const gender = GENDERS.get(voice.Gender?.toLowerCase() ?? "");
      if (gender !== undefined) mapped.gender = gender;
      return mapped;
    });
}

type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

// ------------------------------------------------------------------ session

export function createAzureSynthesizerAdapter(sdk: AzureSpeechSdk): SynthesizerAdapter {
  return {
    providerId: PROVIDER_ID,

    async open(params: {
      readonly config: SynthesizerConfig;
      readonly credentials: Credentials;
      readonly encoding: AudioEncoding;
      readonly sampleRate: number;
      readonly language?: LanguageTag;
      readonly signal: AbortSignal;
    }): Promise<Result<SynthesizerSession>> {
      const credentials = azureCredentials(params.credentials);
      if (!credentials.ok) return credentials;

      const output = azureOutputFormat(params.encoding, params.sampleRate);
      const leg = { encoding: params.encoding, sampleRate: params.sampleRate };
      const isPassthrough =
        output.encoding === leg.encoding && output.sampleRate === leg.sampleRate;

      let pending = "";
      /**
       * The last queued synthesis. The SDK synthesizer hands audio to one callback slot,
       * so a second request started before the first settles loses its audio.
       */
      let tail: Promise<void> = Promise.resolve();
      /**
       * Created on first use and discarded by `cancel`. The SDK has no way to stop one
       * synthesis, so cancelling closes the synthesizer and the next utterance opens
       * another.
       */
      let synthesizer: AzureSynthesizer | undefined;
      /** Bumped by `cancel` and `close`, so audio from an abandoned utterance is dropped. */
      let generation = 0;

      const queue: SynthesisEvent[] = [];
      let wake: (() => void) | null = null;
      let isClosed = false;

      const notify = () => {
        const resolve = wake;
        wake = null;
        resolve?.();
      };
      const emit = (event: SynthesisEvent) => {
        queue.push(event);
        notify();
      };

      const discardSynthesizer = () => {
        generation += 1;
        synthesizer?.close();
        synthesizer = undefined;
      };

      const shutDown = () => {
        discardSynthesizer();
        isClosed = true;
        notify();
      };
      params.signal.addEventListener("abort", shutDown, { once: true });

      const synthesise = async (text: string): Promise<void> => {
        synthesizer ??= sdk.createSynthesizer({
          credentials: credentials.value,
          format: output.format,
        });
        const utterance = generation;
        const samples = createSampleBuffer();

        const outcome = await synthesizer.speak(
          buildSsml({
            text,
            voiceId: params.config.voiceId,
            speed: params.config.speed,
            language: params.language,
          }),
          (audio) => {
            if (utterance !== generation) return;
            const data = isPassthrough
              ? audio
              : convertAudio({ data: takeWholeSamples(samples, audio), from: output, to: leg });
            if (data.length === 0) return;
            emit({
              type: "audio",
              chunk: { data, encoding: leg.encoding, sampleRate: leg.sampleRate, timestampMs: 0 },
            });
          },
        );

        if (utterance !== generation) return;
        switch (outcome.kind) {
          case "completed":
            emit({ type: "done", characterCount: text.length });
            return;
          case "failed":
            emit({ type: "error", error: azureError(outcome.failure, outcome.details) });
            return;
          case "closed":
            return;
        }
      };

      async function* events(): AsyncIterable<SynthesisEvent> {
        while (true) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (isClosed) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }

      return ok({
        async speak(text: string): Promise<void> {
          pending += text;
        },

        async flush(): Promise<void> {
          const text = pending.trim();
          pending = "";
          if (text === "" || isClosed) return;
          const queuedAt = generation;
          // A cancel or close while this waited means the caller no longer wants it.
          const run = tail.then(() => (queuedAt === generation ? synthesise(text) : undefined));
          tail = run.catch(() => {});
          await run;
        },

        async cancel(): Promise<void> {
          pending = "";
          discardSynthesizer();
          queue.length = 0;
        },

        events: events(),

        async close(): Promise<void> {
          shutDown();
        },
      });
    },

    async listVoices(params: {
      readonly credentials: Credentials;
      readonly signal?: AbortSignal;
    }): Promise<Result<readonly Voice[]>> {
      const credentials = azureCredentials(params.credentials);
      if (!credentials.ok) return credentials;

      const request: ProviderRequestDraft = {
        url: `https://${credentials.value.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
        headers: { "Ocp-Apim-Subscription-Key": credentials.value.apiKey },
        providerId: PROVIDER_ID,
      };
      if (params.signal !== undefined) request.signal = params.signal;

      const response = await providerFetchJson<unknown>(request);
      if (!response.ok) return response;

      const parsed = voicesResponseSchema.safeParse(response.value);
      if (!parsed.success) {
        return err(
          appError(
            "provider_error",
            "Azure Speech returned a voice list VoxAI does not recognise. This usually means the provider changed its API.",
            { details: { provider: PROVIDER_ID }, retryable: false, cause: parsed.error },
          ),
        );
      }
      return ok(mapAzureVoices(parsed.data));
    },
  };
}

export const azureSynthesizerAdapter = createAzureSynthesizerAdapter(azureSpeechSdk);
