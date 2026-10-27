import { appError, err, ok, type AppError, type Result } from "@voxai/core";
import {
  AudioConfig,
  AudioInputStream,
  AudioStreamFormat,
  AutoDetectSourceLanguageConfig,
  AutoDetectSourceLanguageResult,
  CancellationDetails,
  CancellationErrorCode,
  CancellationReason,
  LanguageIdMode,
  PhraseListGrammar,
  PropertyId,
  ResultReason,
  SpeechConfig,
  SpeechRecognizer,
  SpeechSynthesisOutputFormat,
  SpeechSynthesizer,
} from "microsoft-cognitiveservices-speech-sdk";
import { requireCredential } from "./http";
import { probeRequest, type CredentialProbe } from "./probe";
import type { Credentials } from "./types";

/**
 * Azure Speech, behind a seam the adapters can be tested through.
 *
 * The only module that imports Microsoft's Speech SDK. Its WebSocket protocol is not
 * publicly documented, so the adapters drive the SDK rather than the wire, and this
 * file reduces the SDK's callback-and-class surface to two small interfaces carrying
 * plain data: a recognizer fed pushed PCM, and a synthesizer that streams one SSML
 * document's audio. `stt/azure.ts` and `tts/azure.ts` hold the logic, and their tests
 * replace `azureSpeechSdk` with a fake.
 */

export const PROVIDER_ID = "azure-speech";

/** The SDK reports offsets and durations in 100-nanosecond ticks. */
export const TICKS_PER_MS = 10_000;

// -------------------------------------------------------------- credentials

export type AzureCredentials = { readonly apiKey: string; readonly region: string };

/**
 * Reads the key and region.
 *
 * The region becomes a hostname for the voice list, so anything but a region name
 * is refused here rather than sent somewhere unexpected.
 */
export function azureCredentials(credentials: Credentials): Result<AzureCredentials> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  const region = requireCredential(credentials, PROVIDER_ID, "region");
  if (!region.ok) return region;

  const name = region.value.trim();
  if (!/^[a-z0-9]+$/i.test(name)) {
    return err(
      appError(
        "credential_missing",
        "Azure Speech needs a region name such as westeurope or centralindia. Update it in Connections.",
        { details: { provider: PROVIDER_ID, field: "region" }, retryable: false },
      ),
    );
  }
  return ok({ apiKey: apiKey.value, region: name });
}

/**
 * Azure Speech, for both transcription and synthesis.
 *
 * The token endpoint is a `POST` with no body, which is Azure's design rather than
 * ours. It is free and region-scoped, so it also catches a valid key paired with the
 * wrong region — a misconfiguration that otherwise presents as calls failing in one
 * deployment and working in another.
 */
export const azureSpeechCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const azure = azureCredentials(credentials);
  if (!azure.ok) return azure;

  return probeRequest({
    url: `https://${azure.value.region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`,
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": azure.value.apiKey },
    providerId: PROVIDER_ID,
    signal,
  });
};

// ------------------------------------------------------------------- errors

/** Why Azure cancelled a recognition or a synthesis, in the terms the engine acts on. */
export type AzureFailure = "credentials" | "rate_limited" | "timeout" | "bad_request" | "service";

function failureFor(code: CancellationErrorCode): AzureFailure {
  switch (code) {
    case CancellationErrorCode.AuthenticationFailure:
    // Azure's 403, which a wrong region or an exhausted free tier also produces.
    case CancellationErrorCode.Forbidden:
      return "credentials";
    case CancellationErrorCode.TooManyRequests:
      return "rate_limited";
    case CancellationErrorCode.ServiceTimeout:
      return "timeout";
    case CancellationErrorCode.BadRequestParameters:
      return "bad_request";
    case CancellationErrorCode.NoError:
    case CancellationErrorCode.ConnectionFailure:
    case CancellationErrorCode.ServiceError:
    case CancellationErrorCode.RuntimeError:
      return "service";
  }
}

function summarise(details: string): string {
  const collapsed = details.replace(/\s+/g, " ").trim();
  if (collapsed === "") return "no detail given";
  return collapsed.length > 300 ? `${collapsed.slice(0, 300)}…` : collapsed;
}

/** An Azure cancellation as the error the rest of Bulbula reports. */
export function azureError(failure: AzureFailure, details: string): AppError {
  const meta = { provider: PROVIDER_ID };
  switch (failure) {
    case "credentials":
      // Azure's details are left out: the message has to tell the user what to fix.
      return appError(
        "credential_missing",
        "Azure Speech rejected the key or region. Reconnect the provider in Connections.",
        { details: meta, retryable: false },
      );
    case "rate_limited":
      return appError("rate_limited", `Azure Speech is rate limiting: ${summarise(details)}`, {
        details: meta,
        retryable: true,
      });
    case "timeout":
      return appError("provider_timeout", `Azure Speech timed out: ${summarise(details)}`, {
        details: meta,
        retryable: true,
      });
    case "bad_request":
      return appError("provider_error", `Azure Speech refused the request: ${summarise(details)}`, {
        details: meta,
        retryable: false,
      });
    case "service":
      return appError("provider_error", `Azure Speech failed: ${summarise(details)}`, {
        details: meta,
        retryable: true,
      });
  }
}

// ------------------------------------------------------------------- locale

/** The locale Azure is given for a tag that names a language and no region. */
const DEFAULT_LOCALES: ReadonlyMap<string, string> = new Map([
  ["en", "en-US"],
  ["hi", "hi-IN"],
  ["bn", "bn-IN"],
  ["gu", "gu-IN"],
  ["kn", "kn-IN"],
  ["ml", "ml-IN"],
  ["mr", "mr-IN"],
  ["or", "or-IN"],
  ["pa", "pa-IN"],
  ["ta", "ta-IN"],
  ["te", "te-IN"],
  ["es", "es-ES"],
  ["fr", "fr-FR"],
  ["de", "de-DE"],
  ["pt", "pt-BR"],
  ["it", "it-IT"],
  ["ja", "ja-JP"],
  ["ko", "ko-KR"],
  ["zh", "zh-CN"],
  ["ar", "ar-SA"],
]);

/**
 * A BCP 47 tag as the `ll-RR` locale Azure requires, or undefined when the tag has no
 * two-letter region and its language has no default here. Azure cancels a recognizer
 * given a bare `hi` with BadRequest, which ends transcription for the call.
 */
export function azureLocale(tag: string): string | undefined {
  const [language = "", ...subtags] = tag.toLowerCase().split("-");
  const region = subtags.find((subtag) => /^[a-z]{2}$/.test(subtag));
  if (region !== undefined) return `${language}-${region.toUpperCase()}`;
  return DEFAULT_LOCALES.get(language);
}

// --------------------------------------------------------------- recognizer

export type AzureRecognitionLanguage =
  | { readonly kind: "fixed"; readonly language: string }
  /** Continuous language identification across up to ten candidates. */
  | { readonly kind: "detect"; readonly candidates: readonly string[] };

/** What the recognizer observed, as plain data. Times are in SDK ticks. */
export type AzureRecognizerEvent =
  | {
      readonly type: "recognizing";
      readonly text: string;
      readonly offsetTicks: number;
      readonly durationTicks: number;
    }
  | {
      readonly type: "recognized";
      readonly text: string;
      readonly offsetTicks: number;
      readonly durationTicks: number;
      /** Present only when the recognizer was detecting the language. */
      readonly language: string | undefined;
    }
  | { readonly type: "speech_start"; readonly offsetTicks: number }
  | { readonly type: "canceled"; readonly failure: AzureFailure; readonly details: string }
  /** The session ended, after the end of the pushed audio or a fatal cancellation. */
  | { readonly type: "stopped" };

export type AzureRecognizerOptions = {
  readonly credentials: AzureCredentials;
  /** Rate of the 16-bit mono PCM that `write` receives. */
  readonly sampleRate: number;
  readonly language: AzureRecognitionLanguage;
  /** Silence that ends a phrase, which is when `recognized` fires. */
  readonly segmentationSilenceMs: number;
  /** Phrases to bias recognition toward. */
  readonly phrases: readonly string[];
  readonly onEvent: (event: AzureRecognizerEvent) => void;
};

export type AzureRecognizer = {
  /** Starts continuous recognition. Authentication fails later, as a `canceled` event. */
  readonly start: () => Promise<Result<void>>;
  /** Pushes 16-bit little-endian mono PCM at the configured rate. */
  readonly write: (pcm: Uint8Array) => void;
  /** Ends the audio, waits for the last phrase, then stops recognition. */
  readonly finish: () => Promise<void>;
  /** Tears everything down without waiting. */
  readonly close: () => void;
};

// -------------------------------------------------------------- synthesizer

/** The raw output formats the synthesizer is asked for. Checked against the SDK's enum. */
export type AzureOutputFormat = Extract<
  keyof typeof SpeechSynthesisOutputFormat,
  "Raw8Khz8BitMonoMULaw" | "Raw8Khz16BitMonoPcm" | "Raw16Khz16BitMonoPcm" | "Raw24Khz16BitMonoPcm"
>;

export type AzureSynthesisOutcome =
  | { readonly kind: "completed" }
  | { readonly kind: "failed"; readonly failure: AzureFailure; readonly details: string }
  /** `close` was called while this synthesis was in flight. */
  | { readonly kind: "closed" };

export type AzureSynthesizerOptions = {
  readonly credentials: AzureCredentials;
  readonly format: AzureOutputFormat;
};

export type AzureSynthesizer = {
  /** Synthesises one SSML document, handing over audio as it arrives. */
  readonly speak: (
    ssml: string,
    onAudio: (audio: Uint8Array) => void,
  ) => Promise<AzureSynthesisOutcome>;
  /** Stops any in-flight synthesis. The synthesizer cannot be used again. */
  readonly close: () => void;
};

export type AzureSpeechSdk = {
  readonly createRecognizer: (options: AzureRecognizerOptions) => AzureRecognizer;
  readonly createSynthesizer: (options: AzureSynthesizerOptions) => AzureSynthesizer;
};

// ---------------------------------------------------------- SDK implementation

/**
 * How long `finish` waits for Azure to report the last phrase after the audio ends,
 * before stopping regardless.
 */
const FLUSH_TIMEOUT_MS = 5_000;

/** Azure's accepted range for the segmentation silence timeout. */
const SEGMENTATION_SILENCE_RANGE = { min: 100, max: 5_000 } as const;

function speechConfigFor(credentials: AzureCredentials): SpeechConfig {
  return SpeechConfig.fromSubscription(credentials.apiKey, credentials.region);
}

function createSdkRecognizer(options: AzureRecognizerOptions): AzureRecognizer {
  const speechConfig = speechConfigFor(options.credentials);
  const silenceMs = Math.min(
    SEGMENTATION_SILENCE_RANGE.max,
    Math.max(SEGMENTATION_SILENCE_RANGE.min, Math.round(options.segmentationSilenceMs)),
  );
  speechConfig.setProperty(PropertyId.Speech_SegmentationSilenceTimeoutMs, String(silenceMs));

  const stream = AudioInputStream.createPushStream(
    AudioStreamFormat.getWaveFormatPCM(options.sampleRate, 16, 1),
  );
  const audioConfig = AudioConfig.fromStreamInput(stream);

  const { language } = options;
  let recognizer: SpeechRecognizer;
  if (language.kind === "fixed") {
    speechConfig.speechRecognitionLanguage = language.language;
    recognizer = new SpeechRecognizer(speechConfig, audioConfig);
  } else {
    const detection = AutoDetectSourceLanguageConfig.fromLanguages([...language.candidates]);
    // Continuous rather than at-start, so a caller who switches language mid-call is
    // followed. The SDK moves to the v2 endpoint for it.
    detection.mode = LanguageIdMode.Continuous;
    recognizer = SpeechRecognizer.FromConfig(speechConfig, detection, audioConfig);
  }

  if (options.phrases.length > 0) {
    PhraseListGrammar.fromRecognizer(recognizer).addPhrases([...options.phrases]);
  }

  const stopped = new Promise<void>((resolve) => {
    recognizer.sessionStopped = () => {
      resolve();
      options.onEvent({ type: "stopped" });
    };
  });
  let isClosed = false;

  recognizer.recognizing = (_sender, event) => {
    options.onEvent({
      type: "recognizing",
      text: event.result.text,
      offsetTicks: event.result.offset,
      durationTicks: event.result.duration,
    });
  };
  recognizer.recognized = (_sender, event) => {
    // `NoMatch` is a phrase of noise with no words in it.
    if (event.result.reason !== ResultReason.RecognizedSpeech) return;
    options.onEvent({
      type: "recognized",
      text: event.result.text,
      offsetTicks: event.result.offset,
      durationTicks: event.result.duration,
      language:
        language.kind === "detect"
          ? AutoDetectSourceLanguageResult.fromResult(event.result).language
          : undefined,
    });
  };
  recognizer.speechStartDetected = (_sender, event) => {
    options.onEvent({ type: "speech_start", offsetTicks: event.offset });
  };
  recognizer.canceled = (_sender, event) => {
    // `EndOfStream` is the pushed audio running out, which `finish` asked for.
    if (event.reason !== CancellationReason.Error) return;
    options.onEvent({
      type: "canceled",
      failure: failureFor(event.errorCode),
      details: event.errorDetails,
    });
  };
  const close = () => {
    if (isClosed) return;
    isClosed = true;
    stream.close();
    recognizer.close();
  };

  return {
    start: () =>
      new Promise((resolve) => {
        recognizer.startContinuousRecognitionAsync(
          () => resolve(ok(undefined)),
          (details) => resolve(err(azureError("service", details))),
        );
      }),

    write(pcm) {
      if (isClosed) return;
      // A copy, because the SDK keeps the buffer and the caller's may be a view.
      stream.write(pcm.slice().buffer);
    },

    async finish() {
      if (isClosed) return;
      stream.close();
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        stopped,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, FLUSH_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
      if (isClosed) return;
      await new Promise<void>((resolve) => {
        recognizer.stopContinuousRecognitionAsync(resolve, () => resolve());
      });
    },

    close,
  };
}

function createSdkSynthesizer(options: AzureSynthesizerOptions): AzureSynthesizer {
  const speechConfig = speechConfigFor(options.credentials);
  speechConfig.speechSynthesisOutputFormat = SpeechSynthesisOutputFormat[options.format];
  // No audio device: the audio arrives through `synthesizing` and nowhere else.
  const synthesizer = new SpeechSynthesizer(speechConfig, null);

  let onAudio: ((audio: Uint8Array) => void) | undefined;
  const inFlight = new Set<(outcome: AzureSynthesisOutcome) => void>();
  let isClosed = false;

  synthesizer.synthesizing = (_sender, event) => {
    const audio = event.result.audioData;
    if (audio.byteLength > 0) onAudio?.(new Uint8Array(audio));
  };

  return {
    speak(ssml, audio) {
      if (isClosed) return Promise.resolve({ kind: "closed" });
      return new Promise((resolve) => {
        const settle = (outcome: AzureSynthesisOutcome) => {
          if (!inFlight.delete(settle)) return;
          onAudio = undefined;
          resolve(outcome);
        };
        inFlight.add(settle);
        onAudio = audio;

        synthesizer.speakSsmlAsync(
          ssml,
          (result) => {
            if (result.reason === ResultReason.SynthesizingAudioCompleted) {
              settle({ kind: "completed" });
              return;
            }
            const cancellation = CancellationDetails.fromResult(result);
            settle({
              kind: "failed",
              failure: failureFor(cancellation.ErrorCode),
              details: cancellation.errorDetails,
            });
          },
          (details) => settle({ kind: "failed", failure: "service", details }),
        );
      });
    },

    close() {
      if (isClosed) return;
      isClosed = true;
      // Settled here because the SDK makes no promise to call back a synthesis it was
      // closed in the middle of, and a flush awaiting one would hang the turn.
      for (const settle of inFlight) settle({ kind: "closed" });
      synthesizer.close();
    },
  };
}

/** The real SDK, which the adapters use unless a test hands them a fake. */
export const azureSpeechSdk: AzureSpeechSdk = {
  createRecognizer: createSdkRecognizer,
  createSynthesizer: createSdkSynthesizer,
};
