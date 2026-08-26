import { z } from "zod";
import { jsonValueSchema } from "./tool";

/**
 * The conversation record: who said what, when, and how long each stage took.
 */

export const turnRoles = ["agent", "user", "system", "tool"] as const;
export const turnRoleSchema = z.enum(turnRoles);
export type TurnRole = z.infer<typeof turnRoleSchema>;

/**
 * Where the time went on one agent turn.
 *
 * Recorded per turn rather than averaged per call, because the turn that felt
 * slow is the one worth explaining, and an average hides it. The four stages are
 * measured separately because they have different fixes: slow transcription means
 * changing endpointing, slow generation means a smaller model, slow synthesis
 * means a smaller buffer.
 */
export const turnLatencySchema = z.object({
  /** Speech end to final transcript. Includes the endpointing wait. */
  transcriberMs: z.number().int().min(0),
  /** Transcript sent to first token back. */
  llmMs: z.number().int().min(0),
  /** First token to first audio byte. */
  synthesizerMs: z.number().int().min(0),
  /**
   * Speech end to the caller hearing the first word. The number that decides
   * whether the agent feels responsive, and not the sum of the three above: the
   * stages overlap, since synthesis starts while the model is still generating.
   */
  totalMs: z.number().int().min(0),
});

export type TurnLatency = z.infer<typeof turnLatencySchema>;

/**
 * A tool the agent invoked during a turn.
 *
 * `durationMs` matters as much as the result: a tool call is the most common
 * cause of a long silence mid-call, and a caller hearing three seconds of nothing
 * usually says "hello?" and derails the turn.
 */
export const toolInvocationSchema = z.object({
  toolName: z.string().min(1).max(100),
  arguments: z.record(z.string(), jsonValueSchema),
  result: jsonValueSchema.optional(),
  errorMessage: z.string().max(1000).optional(),
  durationMs: z.number().int().min(0),
});

export type ToolInvocation = z.infer<typeof toolInvocationSchema>;

export const transcriptTurnSchema = z.object({
  id: z.string().uuid(),
  callId: z.string().uuid(),
  /** Position in the conversation, starting at 0. */
  sequence: z.number().int().min(0),
  role: turnRoleSchema,
  text: z.string(),
  /** Milliseconds from the start of the call, so a turn lines up with the recording. */
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  /**
   * Set when the other party cut this turn off. Worth surfacing in the UI: a
   * transcript full of interrupted agent turns means the agent is talking too
   * long, which no other field reveals.
   */
  interrupted: z.boolean().default(false),
  /** Present on agent turns. */
  latency: turnLatencySchema.optional(),
  toolCalls: z.array(toolInvocationSchema).default([]),
  /**
   * The transcriber's own confidence, 0 to 1, on user turns. A low score explains
   * an agent reply that looks like a non-sequitur.
   */
  confidence: z.number().min(0).max(1).optional(),
  /** Detected language, when the agent is multilingual and the caller switched. */
  language: z.string().max(20).optional(),
});

export type TranscriptTurn = z.infer<typeof transcriptTurnSchema>;

/**
 * Aggregate conversation quality for one call.
 *
 * These are the numbers that diagnose an agent that "feels wrong" without any
 * single call being obviously broken.
 */
export const conversationMetricsSchema = z.object({
  turnCount: z.number().int().min(0),
  /** Times the caller cut the agent off. High values mean the agent over-talks. */
  userInterruptedAgent: z.number().int().min(0),
  /**
   * Times the agent cut the caller off. Almost always a sign that endpointing is
   * too aggressive, and the fastest way to make callers hang up.
   */
  agentInterruptedUser: z.number().int().min(0),
  /**
   * Agent speech divided by caller speech. Above about 3 the agent is lecturing
   * rather than conversing, whatever the transcript says.
   */
  talkToListenRatio: z.number().min(0),
  /** The agent's longest uninterrupted stretch. Long ones lose callers. */
  longestAgentTurnMs: z.number().int().min(0),
  /** Median and worst-case response latency across the call. */
  medianResponseMs: z.number().int().min(0),
  p95ResponseMs: z.number().int().min(0),
  /** Total silence, which reads as dead air to the caller. */
  silenceMs: z.number().int().min(0),
});

export type ConversationMetrics = z.infer<typeof conversationMetricsSchema>;
