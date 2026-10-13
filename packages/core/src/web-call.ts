import { z } from "zod";
import { callStatusSchema, hangupReasonSchema } from "./call";
import { errorCodes } from "./result";
import { turnLatencySchema } from "./transcript";

/**
 * Browser test calls: the contract between the dashboard, the engine, and the browser.
 *
 * A test call has two legs. The dashboard's server asks the engine to create the call over
 * the internal API, because only the server holds `ENGINE_INTERNAL_TOKEN`. The engine answers
 * with a short-lived signed media URL, and the browser opens that socket itself and speaks
 * the frame protocol below. Every shape that crosses either leg is declared here once, so the
 * engine's `web` telephony adapter and the browser client cannot drift apart.
 */

// ----------------------------------------------------------- creating the call

/** `POST /calls/web` on the engine, sent by the dashboard's server. */
export const engineWebCallRequestSchema = z.object({
  workspaceId: z.string().uuid(),
  agentId: z.string().uuid(),
});

export type EngineWebCallRequest = z.infer<typeof engineWebCallRequestSchema>;

export const engineWebCallResponseSchema = z.object({
  callId: z.string().uuid(),
  /** `ws(s)://…/media/<callId>?token=…`. Valid once, and only until `expiresAt`. */
  mediaUrl: z.string().url(),
  /** Epoch milliseconds after which the media URL is refused. */
  expiresAt: z.number().int(),
});

export type EngineWebCallResponse = z.infer<typeof engineWebCallResponseSchema>;

/** The body every engine endpoint answers a failure with. */
export const engineErrorBodySchema = z.object({
  error: z.object({ code: z.enum(errorCodes), message: z.string() }),
});

// ------------------------------------------------------------- browser to engine

/**
 * Audio arrives as base64 inside a JSON text frame rather than as a binary frame, so each
 * chunk carries the browser's capture timestamp. See the `web` adapter for the reasoning.
 */
const clientStartFrameSchema = z.object({
  event: z.literal("start"),
  callId: z.string().min(1),
  streamId: z.string().min(1),
  customParameters: z.record(z.string(), z.string()).optional(),
});

const clientMediaFrameSchema = z.object({
  event: z.literal("media"),
  media: z.object({
    /** Milliseconds since the client opened its capture, from the browser's clock. */
    timestamp: z.coerce.number().min(0),
    /** Base64 of 16kHz mono linear16, little-endian. */
    payload: z.string(),
  }),
});

/** Queued playback reached a marker the engine sent, or was cleared past it. */
const clientMarkFrameSchema = z.object({
  event: z.literal("mark"),
  mark: z.object({ name: z.string() }),
});

const clientDtmfFrameSchema = z.object({
  event: z.literal("dtmf"),
  dtmf: z.object({ digit: z.string().min(1), timestamp: z.coerce.number().min(0).optional() }),
});

/** The caller hanging up, as distinct from the socket dropping. */
const clientStopFrameSchema = z.object({
  event: z.literal("stop"),
  stop: z.object({ reason: z.string().optional() }).optional(),
});

export const webClientFrameSchema = z.discriminatedUnion("event", [
  clientStartFrameSchema,
  clientMediaFrameSchema,
  clientMarkFrameSchema,
  clientDtmfFrameSchema,
  clientStopFrameSchema,
]);

export type WebClientFrame = z.infer<typeof webClientFrameSchema>;

// ------------------------------------------------------------- engine to browser

/**
 * What the conversation reports while it runs, for a client that can show it.
 *
 * Only the browser test call carries these today. A carrier's media socket has no channel
 * for them, so its adapter has nothing to publish to.
 */
const userSpeechFrameSchema = z.object({
  /** What the transcriber has heard of the caller's current utterance so far. */
  event: z.literal("user_speech"),
  text: z.string(),
});

const turnFrameSchema = z.object({
  event: z.literal("turn"),
  turn: z.object({
    sequence: z.number().int().min(0),
    role: z.enum(["user", "agent"]),
    text: z.string(),
    interrupted: z.boolean(),
    /** Present on agent turns whose four stages were all measured. */
    latency: turnLatencySchema.optional(),
  }),
});

const endedFrameSchema = z.object({
  event: z.literal("ended"),
  ended: z.object({
    status: callStatusSchema,
    hangupReason: hangupReasonSchema,
    /** Written for the user. Present when the call failed. */
    message: z.string().optional(),
  }),
});

export const liveCallEventSchema = z.discriminatedUnion("event", [
  userSpeechFrameSchema,
  turnFrameSchema,
  endedFrameSchema,
]);

export type LiveCallEvent = z.infer<typeof liveCallEventSchema>;

export const webServerFrameSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("media"), media: z.object({ payload: z.string() }) }),
  /** Drop everything queued for playback: the caller interrupted. */
  z.object({ event: z.literal("clear") }),
  /** Echo this back as a client `mark` once playback reaches it. */
  z.object({ event: z.literal("mark"), mark: z.object({ name: z.string() }) }),
  /** The agent ended the call. The socket closes next. */
  z.object({ event: z.literal("hangup") }),
  userSpeechFrameSchema,
  turnFrameSchema,
  endedFrameSchema,
]);

export type WebServerFrame = z.infer<typeof webServerFrameSchema>;
