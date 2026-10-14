import { v1, type protos } from "@google-cloud/text-to-speech";
import {
  appError,
  err,
  ok,
  type AudioEncoding,
  type Result,
  type SynthesizerConfig,
} from "@voxai/core";
import { z } from "zod";
import {
  clientOptions,
  eventChannel,
  fromCancellableStream,
  grpcError,
  parseServiceAccount,
  GOOGLE_PROVIDER_ID,
  type GrpcStream,
  type ServiceAccount,
} from "../google-cloud";
import { createStreamConverter } from "../audio";
import type { CredentialProbe } from "../probe";
import type { SynthesisEvent, SynthesizerAdapter, SynthesizerSession, Voice } from "../types";

/**
 * Google Cloud Text-to-Speech streaming synthesis, which only Chirp 3 HD voices offer.
 *
 * One streaming call synthesises one utterance: it opens on the utterance's first
 * `speak()`, is half-closed by `flush()`, and its end is the utterance's `done`.
 * Utterances play in order even when the next one opens while the last is still
 * sending audio.
 */

type StreamingSynthesizeRequest = protos.google.cloud.texttospeech.v1.IStreamingSynthesizeRequest;
type GoogleVoice = protos.google.cloud.texttospeech.v1.IVoice;

const CHIRP_3_HD = "Chirp3-HD";
const WAV_HEADER_BYTES = 44;

/** The locale at the front of a voice name: `en-US-Chirp3-HD-Charon` is `en-US`. */
export function voiceLocale(voiceId: string): string | undefined {
  return /^([a-z]{2,3}-[A-Z]{2})-/.exec(voiceId)?.[1];
}

export function buildConfigRequest(params: {
  readonly config: SynthesizerConfig;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
  readonly language: string | undefined;
}): StreamingSynthesizeRequest {
  const { config } = params;
  return {
    streamingConfig: {
      voice: {
        name: config.voiceId,
        // The voice's own locale first: a Chirp voice is refused under any other.
        languageCode: voiceLocale(config.voiceId) ?? params.language ?? "en-US",
      },
      streamingAudioConfig: {
        // `PCM` is raw linear16. `LINEAR16` would add a WAV header to the stream.
        audioEncoding: params.encoding === "mulaw" ? "MULAW" : "PCM",
        sampleRateHertz: params.sampleRate,
        speakingRate: config.speed,
      },
    },
  };
}

/** Removes a WAV header, in case Google adds one to the first chunk. */
export function stripWavHeader(bytes: Uint8Array): Uint8Array {
  const isRiff =
    bytes.length >= WAV_HEADER_BYTES &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  return isRiff ? bytes.subarray(WAV_HEADER_BYTES) : bytes;
}

const responseSchema = z.object({ audioContent: z.instanceof(Uint8Array).nullish() });

/** By enum name, which is how the client decodes enums. */
const genders: ReadonlyMap<string | number, NonNullable<Voice["gender"]>> = new Map([
  ["MALE", "male"],
  ["FEMALE", "female"],
  ["NEUTRAL", "neutral"],
]);

type VoiceDraft = { -readonly [Key in keyof Voice]: Voice[Key] };

/** The voices that can stream, in the picker's shape. */
export function mapVoices(voices: readonly GoogleVoice[]): readonly Voice[] {
  return voices.flatMap((entry) => {
    const name = entry.name ?? "";
    if (!name.includes(CHIRP_3_HD)) return [];
    const voice: VoiceDraft = { id: name, name };
    if (entry.languageCodes !== null && entry.languageCodes !== undefined) {
      voice.languages = entry.languageCodes;
    }
    const gender =
      entry.ssmlGender === null || entry.ssmlGender === undefined
        ? undefined
        : genders.get(entry.ssmlGender);
    if (gender !== undefined) voice.gender = gender;
    return [voice];
  });
}

// ------------------------------------------------------------ connection

/** What a session needs from Google, behind a seam so tests can supply a fake. */
export type SynthesizerConnection = {
  readonly openStream: () => GrpcStream<StreamingSynthesizeRequest>;
  readonly listVoices: () => Promise<readonly GoogleVoice[]>;
  readonly close: () => Promise<void>;
};

export type ConnectSynthesizer = (account: ServiceAccount) => SynthesizerConnection;

const connectSynthesizer: ConnectSynthesizer = (account) => {
  const client = new v1.TextToSpeechClient(clientOptions(account));
  return {
    openStream: () => fromCancellableStream(client.streamingSynthesize()),
    async listVoices() {
      const [response] = await client.listVoices({}, { timeout: 10_000 });
      return response.voices ?? [];
    },
    close: () => client.close(),
  };
};

// --------------------------------------------------------------- session

/** One utterance's streaming call. */
type Utterance = {
  readonly stream: GrpcStream<StreamingSynthesizeRequest>;
  characterCount: number;
  readonly cancellation: AbortController;
  /** Settles on cancellation, so playback stops waiting on a call that may not end promptly. */
  readonly cancelled: Promise<undefined>;
};

export function createGoogleSynthesizerAdapter(connect: ConnectSynthesizer): SynthesizerAdapter {
  return {
    providerId: GOOGLE_PROVIDER_ID,

    async open(params): Promise<Result<SynthesizerSession>> {
      const account = parseServiceAccount(params.credentials);
      if (!account.ok) return account;

      if (!params.config.voiceId.includes(CHIRP_3_HD)) {
        return err(
          appError(
            "invalid_input",
            "Google streams speech only with Chirp 3 HD voices. Pick one in the agent's Voice settings.",
            { details: { provider: GOOGLE_PROVIDER_ID }, retryable: false },
          ),
        );
      }

      const configRequest = buildConfigRequest({
        config: params.config,
        encoding: params.encoding,
        sampleRate: params.sampleRate,
        language: params.language,
      });
      const connection = connect(account.value);
      const channel = eventChannel<SynthesisEvent>();
      const live = new Set<Utterance>();
      let current: Utterance | undefined;
      let playedInOrder: Promise<void> = Promise.resolve();

      async function play(utterance: Utterance): Promise<void> {
        const responses = utterance.stream.responses[Symbol.asyncIterator]();
        const isCancelled = () => utterance.cancellation.signal.aborted;
        const format = { encoding: params.encoding, sampleRate: params.sampleRate };
        const wholeSamples = createStreamConverter(format, format);
        let isFirstChunk = true;
        try {
          while (!isCancelled()) {
            const next = await Promise.race([responses.next(), utterance.cancelled]);
            if (next === undefined || isCancelled() || next.done === true) break;
            const response = responseSchema.safeParse(next.value);
            const audio = response.success ? response.data.audioContent : undefined;
            if (audio === undefined || audio === null || audio.length === 0) continue;
            const data = wholeSamples(isFirstChunk ? stripWavHeader(audio) : audio);
            isFirstChunk = false;
            if (data.length === 0) continue;
            channel.push({
              type: "audio",
              chunk: {
                data,
                encoding: params.encoding,
                sampleRate: params.sampleRate,
                // The engine stamps outbound audio against the call's own clock.
                timestampMs: 0,
              },
            });
          }
          if (!isCancelled()) {
            channel.push({ type: "done", characterCount: utterance.characterCount });
          }
        } catch (cause) {
          if (!isCancelled()) {
            channel.push({ type: "error", error: grpcError(cause, "Text-to-Speech") });
          }
        } finally {
          live.delete(utterance);
        }
      }

      const begin = (): Utterance => {
        const cancellation = new AbortController();
        const utterance: Utterance = {
          stream: connection.openStream(),
          characterCount: 0,
          cancellation,
          cancelled: new Promise((resolve) => {
            cancellation.signal.addEventListener("abort", () => resolve(undefined), { once: true });
          }),
        };
        live.add(utterance);
        utterance.stream.write(configRequest);
        const previous = playedInOrder;
        playedInOrder = previous.then(() => play(utterance));
        return utterance;
      };

      const cancelAll = () => {
        for (const utterance of live) {
          utterance.cancellation.abort();
          utterance.stream.cancel();
        }
        live.clear();
        current = undefined;
      };

      const stop = () => {
        cancelAll();
        channel.close();
        void connection.close();
      };
      params.signal.addEventListener("abort", stop, { once: true });

      return ok({
        async speak(text: string): Promise<void> {
          if (text === "" || channel.isClosed) return;
          // An unflushed utterance whose call Google already ended, such as a stale turn
          // left open until the idle timeout, cannot take more text.
          if (current !== undefined && !live.has(current)) current = undefined;
          current ??= begin();
          current.characterCount += text.length;
          current.stream.write({ input: { text } });
        },

        async flush(): Promise<void> {
          current?.stream.end();
          current = undefined;
        },

        async cancel(): Promise<void> {
          cancelAll();
          channel.clear();
        },

        events: channel.events,

        async close(): Promise<void> {
          params.signal.removeEventListener("abort", stop);
          stop();
        },
      });
    },

    async listVoices(params): Promise<Result<readonly Voice[]>> {
      const account = parseServiceAccount(params.credentials);
      if (!account.ok) return account;
      const connection = connect(account.value);
      try {
        return ok(mapVoices(await connection.listVoices()));
      } catch (cause) {
        return err(grpcError(cause, "Text-to-Speech"));
      } finally {
        await connection.close();
      }
    },
  };
}

export const googleSynthesizerAdapter = createGoogleSynthesizerAdapter(connectSynthesizer);

/**
 * Google Text-to-Speech: listing voices is free and needs the account's Text-to-Speech
 * access.
 *
 * A stated exception to the probe policy in `probe.ts`: the gRPC call takes its own
 * timeout rather than a signal, so this ignores `signal` and the probe timeout.
 */
export const googleTextToSpeechCredentialProbe: CredentialProbe = async ({ credentials }) => {
  const voices = await googleSynthesizerAdapter.listVoices({ credentials });
  return voices.ok ? ok(undefined) : voices;
};
