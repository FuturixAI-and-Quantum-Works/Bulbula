import { appError, audioProfileFor, err, type AudioProfile, type Result } from "@voxai/core";
import { z } from "zod";
import { socketMessages } from "../http";
import type { AudioChunk } from "../types";
import type {
  MediaEvent,
  MediaSession,
  PlacedCall,
  TelephonyAdapter,
  TelephonyWebhook,
} from "./types";
import { decodeBase64Audio, encodeBase64Audio, safeJsonParse, type Draft } from "./wire";

/**
 * Browser calls: a `TelephonyAdapter` with no telephony in it.
 *
 * There is no carrier here. The audio comes from the user's microphone over a WebSocket
 * to our own engine, which means half of this interface has nothing to do: no number to
 * dial, no credentials to hold, no provider webhook to verify, no call to transfer.
 *
 * The temptation is to make those methods succeed quietly so the shape looks complete.
 * That would be worse than failing: a `placeCall` that resolves without placing a call
 * leaves the engine waiting for a media stream that will never open, and the symptom is a
 * call stuck in `queued` with nothing in any log. So each unsupported method returns a
 * specific error naming what is actually required instead.
 *
 * Two things genuinely differ rather than being absent:
 *
 * **16kHz linear16.** No PSTN leg means no 8kHz downsample, so this is the only profile in
 * the registry above telephone quality. Transcription accuracy is noticeably better, which
 * makes a browser call a poor predictor of how the same agent will sound on a phone.
 *
 * **The socket is ours, so we define the protocol.** Everywhere else the provider dictates
 * the frame format; here it is the contract between this file and our own browser client.
 * It is documented below and deliberately kept close to Twilio's shape, so that reading
 * one after the other does not require holding two mental models.
 */

const providerId = "web";

/** 16kHz linear16, per the registry. */
const webAudio: AudioProfile = audioProfileFor(providerId);

// ------------------------------------------------------------------- protocol

/**
 * What the browser client sends us.
 *
 * Audio arrives as base64 inside a JSON text frame rather than as a binary frame. Binary
 * would save the encoding overhead, but it cannot carry a timestamp, and without one there
 * is no way to align the transcript against what the caller heard — the browser's own
 * capture clock is the only source for that, since network jitter makes our arrival time
 * useless. The overhead is a third more bytes on a 16kHz mono stream, which is not the
 * constraint on a browser call.
 */
const clientStartSchema = z.object({
  event: z.literal("start"),
  callId: z.string().min(1),
  streamId: z.string().min(1),
  /** Whatever the client was handed when the call was created, echoed back. */
  customParameters: z.record(z.string(), z.string()).optional(),
});

const clientMediaSchema = z.object({
  event: z.literal("media"),
  media: z.object({
    /** Milliseconds since the client opened its capture, from the browser's clock. */
    timestamp: z.coerce.number().min(0),
    payload: z.string(),
  }),
});

/**
 * The client reporting that queued playback reached a marker.
 *
 * This is the browser's equivalent of Twilio's `mark` echo, and it exists for the same
 * reason: audio sent is not audio heard. A browser buffers in its `AudioContext`, so the
 * gap is smaller than a carrier's but not zero, and barge-in still has to be driven by
 * what the caller has actually heard.
 */
const clientMarkSchema = z.object({
  event: z.literal("mark"),
  mark: z.object({ name: z.string() }),
});

const clientDtmfSchema = z.object({
  event: z.literal("dtmf"),
  dtmf: z.object({ digit: z.string().min(1), timestamp: z.coerce.number().min(0).optional() }),
});

/** The client hanging up, as distinct from its socket dropping. */
const clientStopSchema = z.object({
  event: z.literal("stop"),
  stop: z.object({ reason: z.string().optional() }).optional(),
});

const clientFrameSchema = z.discriminatedUnion("event", [
  clientStartSchema,
  clientMediaSchema,
  clientMarkSchema,
  clientDtmfSchema,
  clientStopSchema,
]);

/**
 * Parses one frame from the browser client.
 *
 * Validated as strictly as a carrier's frames, and for a sharper reason: this socket is
 * reachable by anything a user can point at it. The client is our code, but the connection
 * is not trusted just because the code is ours — a browser tab is the easiest thing in the
 * system for someone to send hand-written frames down.
 */
export function parseWebFrame(text: string): MediaEvent {
  const json = safeJsonParse(text);
  if (json === null) {
    return {
      type: "error",
      error: appError("provider_error", "The browser client sent a frame that is not valid JSON.", {
        details: { provider: providerId },
        retryable: false,
      }),
    };
  }

  const parsed = clientFrameSchema.safeParse(json);
  if (!parsed.success) {
    return {
      type: "error",
      error: appError(
        "provider_error",
        "The browser client sent a frame in an unrecognised shape.",
        {
          details: { provider: providerId },
          retryable: false,
          cause: parsed.error,
        },
      ),
    };
  }

  const frame = parsed.data;
  switch (frame.event) {
    case "start": {
      const event: Draft<Extract<MediaEvent, { type: "start" }>> = {
        type: "start",
        providerCallId: frame.callId,
        streamId: frame.streamId,
        audio: webAudio,
      };
      if (frame.customParameters !== undefined) {
        event.customParameters = frame.customParameters;
      }
      // `from` and `to` stay absent rather than being filled with a placeholder: a browser
      // call has no number on either end, and `TelephonyMetadata` models that as null.
      return event;
    }

    case "media":
      return {
        type: "audio",
        chunk: {
          data: decodeBase64Audio(frame.media.payload),
          encoding: webAudio.encoding,
          sampleRate: webAudio.sampleRate,
          timestampMs: frame.media.timestamp,
        },
      };

    case "mark":
      return { type: "mark_reached", name: frame.mark.name };

    case "dtmf":
      // Kept even though the registry says this provider has no DTMF: a browser client can
      // render a keypad, and an agent whose flow expects digits should work in the test
      // console as well as on a phone.
      return { type: "dtmf", digit: frame.dtmf.digit, timestampMs: frame.dtmf.timestamp ?? 0 };

    case "stop": {
      const event: Draft<Extract<MediaEvent, { type: "stop" }>> = { type: "stop" };
      if (frame.stop?.reason !== undefined) event.reason = frame.stop.reason;
      return event;
    }
  }
}

// -------------------------------------------------- the unsupported operations

/**
 * A browser call cannot be placed from the server.
 *
 * The direction is inverted compared to every other provider: the client opens the media
 * socket, and the call exists because it connected. There is nothing for the engine to
 * dial. `invalid_state` rather than a generic failure because the fix is to change how the
 * call was started, not to retry it.
 */
function placeCall(): Promise<Result<PlacedCall>> {
  return Promise.resolve(
    err(
      appError(
        "invalid_state",
        "A browser call cannot be placed from the server. The browser opens the media stream itself, and the call begins when it connects.",
        { details: { provider: providerId }, retryable: false },
      ),
    ),
  );
}

/**
 * Ending a browser call means closing its socket, which needs the session.
 *
 * `endCall` exists for calls we hold no session for — a queued call, or one whose worker
 * died. Neither can happen here: a browser call has no queue, and if the worker holding
 * the socket died then the socket died with it and the call is already over.
 */
function endCall(): Promise<Result<void>> {
  return Promise.resolve(
    err(
      appError(
        "invalid_state",
        "A browser call ends when its media stream closes; there is no separate call to end. Use the media session's hangup instead.",
        { details: { provider: providerId }, retryable: false },
      ),
    ),
  );
}

function transferCall(): Promise<Result<void>> {
  return Promise.resolve(
    err(
      appError(
        "invalid_state",
        "A browser call cannot be transferred: there is no carrier leg to hand to another number. Place an outbound call to the destination instead.",
        { details: { provider: providerId }, retryable: false },
      ),
    ),
  );
}

/**
 * There are no webhooks to verify.
 *
 * Reached only by a misrouted request, so the answer is `forbidden` rather than a
 * description of the shape it should have had. Nothing signs a request to this endpoint,
 * and an unsigned request must never be treated as trusted merely because this provider
 * has no signature scheme — which is exactly the reasoning that would turn "no webhooks"
 * into an open relay.
 */
function parseWebhook(): Result<TelephonyWebhook> {
  return err(
    appError("forbidden", "Browser calls do not use webhooks.", {
      details: { provider: providerId },
      retryable: false,
    }),
  );
}

// --------------------------------------------------------------- media session

/** Audio to the browser, in the same shape the client sends. */
function outboundMediaFrame(chunk: AudioChunk): string {
  return JSON.stringify({
    event: "media",
    media: { payload: encodeBase64Audio(chunk.data) },
  });
}

/**
 * Attaches the browser's media socket.
 *
 * Simpler than the carrier adapters in one respect — no stream id is needed to address
 * outbound frames, because the socket is the call — and identical in the respect that
 * matters: `clear` and `mark` behave the same way, so barge-in is not a special case in
 * the engine for browser calls.
 */
function attachMediaSocket(params: {
  readonly socket: WebSocket;
  readonly signal: AbortSignal;
}): MediaSession {
  const { socket, signal } = params;

  const send = (frame: string): Promise<void> => {
    if (socket.readyState === WebSocket.OPEN) socket.send(frame);
    return Promise.resolve();
  };

  const events: AsyncIterable<MediaEvent> = {
    async *[Symbol.asyncIterator]() {
      for await (const message of socketMessages(socket, signal)) {
        if (message instanceof ArrayBuffer) {
          yield {
            type: "error",
            error: appError(
              "provider_error",
              "The browser client sent a binary frame; audio must be base64 inside a JSON frame so it carries a capture timestamp.",
              { details: { provider: providerId }, retryable: false },
            ),
          };
          continue;
        }

        yield parseWebFrame(message);
      }
    },
  };

  return {
    events,
    writeAudio: (chunk) => send(outboundMediaFrame(chunk)),
    /**
     * Tells the client to drop whatever it has queued for playback.
     *
     * The browser holds a shorter buffer than a carrier, but not a negligible one — enough
     * that without this the agent audibly keeps talking over an interruption.
     */
    clear: () => send(JSON.stringify({ event: "clear" })),
    /** Queues a marker the client echoes back once playback reaches it. */
    mark: (name) => send(JSON.stringify({ event: "mark", mark: { name } })),
    hangup: async () => {
      if (socket.readyState === WebSocket.OPEN) {
        // Told rather than just dropped, so the client can distinguish the agent ending the
        // call from its own connection failing, and show the right thing.
        socket.send(JSON.stringify({ event: "hangup" }));
        socket.close(1000, "hangup");
      }
    },
    close: async () => {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    },
  };
}

// ----------------------------------------------------------------- the adapter

/**
 * No `searchNumbers`, `buyNumber` or `releaseNumber`.
 *
 * They are optional on the interface, and leaving them off is how the engine and the UI
 * learn this provider has no numbers — better than three methods that exist to return
 * errors, which the UI would have to special-case anyway.
 */
export const webAdapter: TelephonyAdapter = {
  providerId,
  audio: webAudio,
  placeCall,
  endCall,
  transferCall,
  parseWebhook,
  /**
   * The client is told where to connect out of band, when the call is created, so there is
   * no markup to return. The body is empty rather than an error because the engine calls
   * this on the webhook path this provider never takes.
   */
  streamInstruction: () => ({ contentType: "application/json", body: "{}" }),
  attachMediaSocket,
};
