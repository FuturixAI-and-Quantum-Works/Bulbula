import { v2, type protos } from "@google-cloud/speech";
import { err, ok, type AudioEncoding, type Result, type TranscriberConfig } from "@voxai/core";
import { z } from "zod";
import { durationMsForBytes } from "../audio";
import {
  clientOptions,
  durationSchema,
  durationToMs,
  eventChannel,
  fromCancellableStream,
  grpcError,
  parseServiceAccount,
  GOOGLE_PROVIDER_ID,
  type GrpcStream,
  type ServiceAccount,
} from "../google-cloud";
import type { CredentialProbe } from "../probe";
import type {
  AudioChunk,
  Credentials,
  TranscriberAdapter,
  TranscriberSession,
  TranscriptEvent,
} from "../types";
import { finalEvent, partialEvent } from "./events";

/**
 * Google Cloud Speech-to-Text v2 streaming recognition.
 *
 * Google ends a streaming call after about five minutes of audio, so a session is a
 * chain of calls: before the limit the adapter opens a fresh call, replays the audio
 * it has not yet seen finalised, and carries the audio offset forward so timestamps
 * stay on one timeline.
 *
 * `SPEECH_ACTIVITY_END` is not mapped to `turn_end`. It is a voice-activity edge, and
 * the engine treats `turn_end` as an end-of-turn model's verdict that pre-empts its
 * silence timer.
 */

type StreamingRecognizeRequest = protos.google.cloud.speech.v2.IStreamingRecognizeRequest;

/** Google's documented ceiling on `audio` in one streaming request. */
export const MAX_AUDIO_BYTES_PER_REQUEST = 15_360;

/** Audio on one call after which the adapter rotates between utterances. */
export const ROTATE_AFTER_MS = 270_000;
/** Audio on one call after which it rotates even mid-utterance. */
export const FORCE_ROTATE_AFTER_MS = 285_000;
/** The most unfinalised audio replayed into a fresh call. */
export const TAIL_LIMIT_MS = 15_000;

// --------------------------------------------------------- models and places

export type SpeechLocation = "global" | "us" | "us-central1";

/** The v1 names the catalogue once offered, onto their v2 equivalents. */
const legacyModelNames: ReadonlyMap<string, string> = new Map([
  ["latest_long", "long"],
  ["latest_short", "short"],
]);

/** Chirp models are served only from regional endpoints, not from `global`. */
const modelLocations: ReadonlyMap<string, SpeechLocation> = new Map([
  ["chirp_2", "us-central1"],
  ["chirp_3", "us"],
]);

export function speechModel(model: string): string {
  return legacyModelNames.get(model) ?? model;
}

export function speechLocation(model: string): SpeechLocation {
  return modelLocations.get(speechModel(model)) ?? "global";
}

/** A regional location is reachable only through its own hostname. */
export function speechApiEndpoint(location: SpeechLocation): string {
  return location === "global" ? "speech.googleapis.com" : `${location}-speech.googleapis.com`;
}

/** The implicit recognizer, which takes its whole configuration from the request. */
export function recognizerName(projectId: string, location: SpeechLocation): string {
  return `projects/${projectId}/locations/${location}/recognizers/_`;
}

// -------------------------------------------------------------- requests

export function buildConfigRequest(params: {
  readonly config: TranscriberConfig;
  readonly projectId: string;
  readonly encoding: AudioEncoding;
  readonly sampleRate: number;
}): StreamingRecognizeRequest {
  const { config } = params;
  const languageCodes = [...new Set([config.language ?? "en-US", ...config.languageHints])];

  return {
    recognizer: recognizerName(params.projectId, speechLocation(config.model)),
    streamingConfig: {
      config: {
        explicitDecodingConfig: {
          encoding: params.encoding === "mulaw" ? "MULAW" : "LINEAR16",
          sampleRateHertz: params.sampleRate,
          audioChannelCount: 1,
        },
        model: speechModel(config.model),
        languageCodes,
        features: { enableAutomaticPunctuation: true },
      },
      streamingFeatures: { interimResults: true, enableVoiceActivityEvents: true },
    },
  };
}

/** One chunk of audio as requests, split to Google's per-request ceiling. */
export function audioRequests(data: Uint8Array): readonly StreamingRecognizeRequest[] {
  const requests: StreamingRecognizeRequest[] = [];
  for (let offset = 0; offset < data.length; offset += MAX_AUDIO_BYTES_PER_REQUEST) {
    requests.push({ audio: data.subarray(offset, offset + MAX_AUDIO_BYTES_PER_REQUEST) });
  }
  return requests;
}

// ------------------------------------------------------------- responses

/** Enums arrive as names from the client, or as numbers from a raw decode. */
const speechEventTypes = {
  SPEECH_EVENT_TYPE_UNSPECIFIED: 0,
  END_OF_SINGLE_UTTERANCE: 1,
  SPEECH_ACTIVITY_BEGIN: 2,
  SPEECH_ACTIVITY_END: 3,
} as const;

const responseSchema = z.object({
  results: z
    .array(
      z.object({
        alternatives: z
          .array(
            z.object({
              transcript: z.string().nullish(),
              confidence: z.number().nullish(),
            }),
          )
          .nullish(),
        isFinal: z.boolean().nullish(),
        resultEndOffset: durationSchema,
        languageCode: z.string().nullish(),
      }),
    )
    .nullish(),
  speechEventType: z.union([z.string(), z.number()]).nullish(),
  speechEventOffset: durationSchema,
});

type RecognizeResponse = z.infer<typeof responseSchema>;

function isSpeechEvent(
  value: RecognizeResponse["speechEventType"],
  name: keyof typeof speechEventTypes,
): boolean {
  return value === name || value === speechEventTypes[name];
}

// ------------------------------------------------------------ connection

/** What a session needs from Google, behind a seam so tests can supply a fake. */
export type RecognizerConnection = {
  readonly openStream: () => GrpcStream<StreamingRecognizeRequest>;
  /** One page of recognizers, which proves the account may use the Speech API. */
  readonly listRecognizers: (parent: string) => Promise<void>;
  readonly close: () => Promise<void>;
};

export type ConnectRecognizer = (
  account: ServiceAccount,
  location: SpeechLocation,
) => RecognizerConnection;

const connectRecognizer: ConnectRecognizer = (account, location) => {
  const client = new v2.SpeechClient(clientOptions(account, speechApiEndpoint(location)));
  return {
    // The underscored method is the raw bidirectional call. The library's
    // `streamingRecognize` helper sends no `recognizer`, which v2 requires.
    openStream: () => fromCancellableStream(client["_streamingRecognize"]()),
    async listRecognizers(parent) {
      await client.listRecognizers(
        { parent, pageSize: 1 },
        { autoPaginate: false, timeout: 6_000 },
      );
    },
    close: () => client.close(),
  };
};

/** The project recognition is billed to: the form's field, else the key file's own. */
function projectIdFor(credentials: Credentials, account: ServiceAccount): string {
  const projectId = credentials["projectId"]?.trim();
  return projectId === undefined || projectId === "" ? account.projectId : projectId;
}

// --------------------------------------------------------------- session

/** One streaming call, and where its audio sits on the session's timeline. */
type Leg = {
  readonly stream: GrpcStream<StreamingRecognizeRequest>;
  /** Session milliseconds at which this call's audio begins. */
  readonly baseMs: number;
  /** Milliseconds of audio written to this call. */
  sentMs: number;
  /** End of the last final result, in this call's milliseconds. */
  finalisedMs: number;
  /** Audio not yet covered by a final, kept for replay into the next call. */
  tail: { readonly startMs: number; readonly durationMs: number; readonly data: Uint8Array }[];
  /** Whether speech has begun since the last final. */
  isMidUtterance: boolean;
  isRetired: boolean;
};

export function createGoogleTranscriberAdapter(connect: ConnectRecognizer): TranscriberAdapter {
  return {
    providerId: GOOGLE_PROVIDER_ID,

    async open(params): Promise<Result<TranscriberSession>> {
      const account = parseServiceAccount(params.credentials);
      if (!account.ok) return account;

      const configRequest = buildConfigRequest({
        config: params.config,
        projectId: projectIdFor(params.credentials, account.value),
        encoding: params.encoding,
        sampleRate: params.sampleRate,
      });
      const connection = connect(account.value, speechLocation(params.config.model));
      const channel = eventChannel<TranscriptEvent>();

      const startLeg = (baseMs: number): Leg => {
        const leg: Leg = {
          stream: connection.openStream(),
          baseMs,
          sentMs: 0,
          finalisedMs: 0,
          tail: [],
          isMidUtterance: false,
          isRetired: false,
        };
        leg.stream.write(configRequest);
        void pump(leg);
        return leg;
      };

      const send = (target: Leg, data: Uint8Array, durationMs: number) => {
        for (const request of audioRequests(data)) target.stream.write(request);
        target.tail.push({ startMs: target.sentMs, durationMs, data });
        target.sentMs += durationMs;
        trimTail(target);
      };

      let leg: Leg | undefined;
      let isConnectionClosed = false;
      const closeConnection = () => {
        if (isConnectionClosed) return;
        isConnectionClosed = true;
        void connection.close();
      };

      /**
       * Moves to a fresh call. The old one is cancelled rather than half-closed: what
       * it finalised has been reported, and what it had not is replayed into the new
       * call, so letting it flush would report that speech twice.
       */
      const rotate = (from: Leg): Leg => {
        from.isRetired = true;
        from.stream.cancel();
        trimTail(from);
        const replayStartMs = from.tail[0]?.startMs ?? from.sentMs;
        const next = startLeg(from.baseMs + replayStartMs);
        for (const piece of from.tail) send(next, piece.data, piece.durationMs);
        return next;
      };

      async function pump(current: Leg): Promise<void> {
        try {
          for await (const raw of current.stream.responses) {
            if (current.isRetired) return;
            // A response that does not parse carries nothing this adapter models.
            const response = responseSchema.safeParse(raw);
            if (!response.success) continue;
            for (const event of interpret(current, response.data)) channel.push(event);
          }
        } catch (cause) {
          if (!current.isRetired) {
            channel.push({ type: "error", error: grpcError(cause, "Speech-to-Text") });
          }
        }
        if (current === leg) {
          channel.close();
          closeConnection();
        }
      }

      const stop = () => {
        if (leg !== undefined) {
          leg.isRetired = true;
          leg.stream.cancel();
        }
        channel.close();
        closeConnection();
      };
      params.signal.addEventListener("abort", stop, { once: true });

      leg = startLeg(0);

      return ok({
        async write(chunk: AudioChunk): Promise<void> {
          if (channel.isClosed || leg === undefined) return;
          if (
            leg.sentMs >= FORCE_ROTATE_AFTER_MS ||
            (leg.sentMs >= ROTATE_AFTER_MS && !leg.isMidUtterance)
          ) {
            leg = rotate(leg);
          }
          send(
            leg,
            chunk.data,
            durationMsForBytes(chunk.data.length, chunk.encoding, chunk.sampleRate),
          );
        },

        async finish(): Promise<void> {
          leg?.stream.end();
        },

        events: channel.events,

        async close(): Promise<void> {
          params.signal.removeEventListener("abort", stop);
          stop();
        },
      });
    },
  };
}

/** Drops audio a final already covers, and audio older than the replay limit. */
function trimTail(leg: Leg): void {
  const oldestMs = leg.sentMs - TAIL_LIMIT_MS;
  while (true) {
    const first = leg.tail[0];
    if (first === undefined) return;
    const endMs = first.startMs + first.durationMs;
    if (endMs > leg.finalisedMs && endMs > oldestMs) return;
    leg.tail.shift();
  }
}

/** One response as transcript events, updating the call's finalised position. */
function interpret(leg: Leg, response: RecognizeResponse): readonly TranscriptEvent[] {
  const events: TranscriptEvent[] = [];
  const at = (callMs: number | undefined) => leg.baseMs + (callMs ?? leg.sentMs);

  if (isSpeechEvent(response.speechEventType, "SPEECH_ACTIVITY_BEGIN")) {
    leg.isMidUtterance = true;
    events.push({
      type: "speech_started",
      timestampMs: at(durationToMs(response.speechEventOffset)),
    });
  }

  let interim = "";
  let interimEndMs: number | undefined;
  let interimConfidence: number | undefined;

  for (const result of response.results ?? []) {
    const alternative = result.alternatives?.[0];
    const text = alternative?.transcript ?? "";
    const endMs = durationToMs(result.resultEndOffset);

    if (result.isFinal === true) {
      const finalEndMs = endMs ?? leg.sentMs;
      const startMs = leg.finalisedMs;
      leg.finalisedMs = Math.max(leg.finalisedMs, finalEndMs);
      leg.isMidUtterance = false;
      if (text.trim() === "") continue;
      events.push(
        finalEvent({
          text: text.trim(),
          timestampMs: at(finalEndMs),
          audioDurationMs: Math.max(0, finalEndMs - startMs),
          confidence: alternative?.confidence ?? undefined,
          language: result.languageCode ?? undefined,
        }),
      );
      continue;
    }

    interim += text;
    interimEndMs = endMs ?? interimEndMs;
    interimConfidence ??= alternative?.confidence ?? undefined;
  }

  if (interim.trim() !== "") {
    leg.isMidUtterance = true;
    events.push(
      partialEvent({
        text: interim.trim(),
        timestampMs: at(interimEndMs),
        confidence: interimConfidence,
      }),
    );
  }

  return events;
}

export const googleTranscriberAdapter = createGoogleTranscriberAdapter(connectRecognizer);

/** Proves the service account may use Speech-to-Text in its project. */
export async function probeGoogleSpeech(
  credentials: Credentials,
  connect: ConnectRecognizer = connectRecognizer,
): Promise<Result<void>> {
  const account = parseServiceAccount(credentials);
  if (!account.ok) return account;
  const connection = connect(account.value, "global");
  try {
    await connection.listRecognizers(
      `projects/${projectIdFor(credentials, account.value)}/locations/global`,
    );
    return ok(undefined);
  } catch (cause) {
    return err(grpcError(cause, "Speech-to-Text"));
  } finally {
    await connection.close();
  }
}

/**
 * Google Speech-to-Text's credential probe.
 *
 * A stated exception to the probe policy in `probe.ts`: the gRPC call takes its own
 * timeout rather than a signal, so this ignores `signal` and the probe timeout.
 */
export const googleSpeechCredentialProbe: CredentialProbe = ({ credentials }) =>
  probeGoogleSpeech(credentials);
