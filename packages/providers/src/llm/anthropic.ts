import {
  appError,
  jsonValueSchema,
  ok,
  type JsonValue,
  type LlmConfig,
  type Result,
} from "@voxai/core";
import { requireCredential } from "../http";
import { endpointProbe, type CredentialProbe, type RestEndpoint } from "../probe";
import { openEventStream, schemaError, sseLines } from "../sse";
import type {
  Credentials,
  LlmAdapter,
  LlmEvent,
  LlmMessage,
  LlmToolCall,
  LlmToolDefinition,
  LlmUsage,
} from "../types";
import { z } from "zod";

/**
 * Anthropic Messages, streamed over SSE.
 *
 * Two differences from OpenAI shape the whole adapter:
 *
 * **The system prompt is a top-level field, not a message.** Anthropic rejects a
 * `system` role inside `messages`, so system turns are hoisted out. A voice agent
 * has exactly one system prompt, but the engine may pass a suffix as a second
 * system turn, so they are joined rather than the first one winning.
 *
 * **Tool results are user messages, not their own role.** A `tool_result` is a
 * content block inside a `user` message, and consecutive results have to be merged
 * into one message — sending them as separate messages is accepted but measurably
 * degrades parallel tool calling on later turns.
 */

const PROVIDER_ID = "anthropic";
const BASE_URL = "https://api.anthropic.com/v1";

/**
 * The API version header. Required on every request.
 *
 * Pinned rather than tracking latest: Anthropic uses this to keep response shapes
 * stable, so bumping it is a deliberate migration with a schema change here, not
 * something to pick up silently.
 */
const API_VERSION = "2023-06-01";

/**
 * Anthropic's REST base URL and the headers that authenticate against it.
 *
 * The one implementation of Anthropic's auth, shared by the streaming request and the
 * credential probe, so the probe cannot send a different key header or API version.
 */
export function anthropicRestEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, PROVIDER_ID, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({
    baseUrl: BASE_URL,
    // `anthropic-version` is required on every request. Without it the API answers
    // 400, and the probe would report a bad key for a good one.
    headers: { "x-api-key": apiKey.value, "anthropic-version": API_VERSION },
  });
}

/** Anthropic: the model list, which is free and needs the key. */
export const anthropicCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: anthropicRestEndpoint,
  path: "/models",
});

// -------------------------------------------------------------- wire schemas

/**
 * The streamed event union, narrowed to what a voice turn needs.
 *
 * `thinking` blocks are recognised and dropped rather than left to fall through
 * the schema: an adaptive-thinking model emits them by default, and treating one
 * as an unknown shape would fail every reply on a reasoning model.
 */
const eventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("message_start"),
    message: z.object({
      usage: z
        .object({
          input_tokens: z.number(),
          output_tokens: z.number().optional(),
          cache_read_input_tokens: z.number().optional(),
        })
        .optional(),
    }),
  }),
  z.object({
    type: z.literal("content_block_start"),
    index: z.number().int(),
    content_block: z.union([
      z.object({ type: z.literal("text") }),
      z.object({ type: z.literal("thinking") }),
      z.object({ type: z.literal("redacted_thinking") }),
      z.object({
        type: z.literal("tool_use"),
        id: z.string(),
        name: z.string(),
      }),
    ]),
  }),
  z.object({
    type: z.literal("content_block_delta"),
    index: z.number().int(),
    delta: z.union([
      z.object({ type: z.literal("text_delta"), text: z.string() }),
      z.object({ type: z.literal("input_json_delta"), partial_json: z.string() }),
      z.object({ type: z.literal("thinking_delta"), thinking: z.string() }),
      z.object({ type: z.literal("signature_delta"), signature: z.string() }),
    ]),
  }),
  z.object({ type: z.literal("content_block_stop"), index: z.number().int() }),
  z.object({
    type: z.literal("message_delta"),
    delta: z.object({ stop_reason: z.string().nullish() }),
    usage: z.object({ output_tokens: z.number().optional() }).optional(),
  }),
  z.object({ type: z.literal("message_stop") }),
  z.object({ type: z.literal("ping") }),
  z.object({
    type: z.literal("error"),
    error: z.object({ type: z.string(), message: z.string() }),
  }),
]);

export type AnthropicEvent = z.infer<typeof eventSchema>;

// -------------------------------------------------------- outbound wire types

type AnthropicContentBlock =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool_use";
      readonly id: string;
      readonly name: string;
      /** The arguments as an object, since Anthropic takes parsed JSON here. */
      readonly input: JsonValue;
    }
  | {
      readonly type: "tool_result";
      readonly tool_use_id: string;
      readonly content: string;
    };

type AnthropicMessage = {
  readonly role: "user" | "assistant";
  readonly content: readonly AnthropicContentBlock[];
};

type AnthropicTool = {
  readonly name: string;
  readonly description: string;
  readonly input_schema: LlmToolDefinition["parameters"];
};

type MessagesRequest = {
  model: string;
  messages: readonly AnthropicMessage[];
  max_tokens: number;
  stream: true;
  system?: string;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  tools?: readonly AnthropicTool[];
  thinking?: { type: "adaptive" };
};

// ---------------------------------------------------------- message mapping

/**
 * Splits our flat message list into Anthropic's system-plus-messages shape.
 *
 * Consecutive tool results are merged into one user message. Anthropic accepts
 * them split across several messages, but the model then learns to stop issuing
 * parallel tool calls, which for a voice agent means two sequential round trips
 * where there was one — audible as a pause.
 */
/**
 * Our message list, split the way the Messages API wants it.
 *
 * Named rather than returned as an anonymous pair so the two halves cannot be
 * swapped at a call site: both are assignable to each other's position once the
 * types are widened, and passing the system prompt as the message list produces a
 * 400 that reads like a model problem.
 */
export type AnthropicRequestMessages = {
  readonly system: string;
  readonly messages: readonly AnthropicMessage[];
};

export function toAnthropicMessages(messages: readonly LlmMessage[]): AnthropicRequestMessages {
  const systemParts: string[] = [];
  const mapped: { role: "user" | "assistant"; content: AnthropicContentBlock[] }[] = [];

  for (const message of messages) {
    if (message.role === "system") {
      systemParts.push(message.content);
      continue;
    }

    if (message.role === "tool") {
      const block: AnthropicContentBlock = {
        type: "tool_result",
        tool_use_id: message.toolCallId,
        content: message.content,
      };
      const last = mapped.at(-1);
      // Merged only into a user message that is itself all tool results, so a
      // genuine user utterance never absorbs one.
      if (last?.role === "user" && last.content.every((item) => item.type === "tool_result")) {
        last.content.push(block);
      } else {
        mapped.push({ role: "user", content: [block] });
      }
      continue;
    }

    if (message.role === "assistant") {
      const content: AnthropicContentBlock[] = [];
      // Text first, then tool calls: Anthropic requires `tool_use` blocks last in
      // an assistant turn, and rejects an empty text block outright.
      if (message.content !== "") {
        content.push({ type: "text", text: message.content });
      }
      for (const call of message.toolCalls ?? []) {
        content.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          // Parsed here because Anthropic takes a JSON object rather than a
          // string. A model's malformed JSON becomes an empty object rather than
          // a thrown error: the tool already ran, and its result is what matters
          // on the replay.
          input: parseArgumentsOrEmpty(call.argumentsJson),
        });
      }
      mapped.push({ role: "assistant", content });
      continue;
    }

    mapped.push({ role: "user", content: [{ type: "text", text: message.content }] });
  }

  return { system: systemParts.join("\n\n"), messages: mapped };
}

/**
 * Parses tool arguments for replay, falling back to an empty object.
 *
 * A malformed value becomes `{}` rather than failing the turn. This is a replay of
 * a call the engine already executed, so the arguments are history — failing here
 * would lose a completed exchange over a value nothing will read again.
 */
function parseArgumentsOrEmpty(argumentsJson: string): JsonValue {
  let decoded: unknown;
  try {
    decoded = JSON.parse(argumentsJson);
  } catch {
    // A model emitting invalid JSON is ordinary, not exceptional.
    return {};
  }
  const parsed = jsonValueSchema.safeParse(decoded);
  return parsed.success ? parsed.data : {};
}

// -------------------------------------------------------- request assembly

/**
 * Whether the model takes adaptive thinking.
 *
 * Claude 4.6 and later reject `budget_tokens` and accept `{type: "adaptive"}`.
 * Only sent when `reasoningEffort` asks for it, because on a phone call thinking
 * usually costs more latency than the turn can absorb.
 */
export function supportsAdaptiveThinking(model: string): boolean {
  return /^claude-(opus-(5|4-[678])|sonnet-5|fable-5|mythos-5)/.test(model);
}

export function buildRequestBody(params: {
  readonly config: LlmConfig;
  readonly messages: readonly LlmMessage[];
  readonly tools?: readonly LlmToolDefinition[];
}): string {
  const { config, messages, tools } = params;
  const { system, messages: mapped } = toAnthropicMessages(messages);

  const body: MessagesRequest = {
    model: config.model,
    messages: mapped,
    max_tokens: config.maxTokens,
    stream: true,
  };

  if (system !== "") body.system = system;

  const thinking =
    config.reasoningEffort !== undefined &&
    config.reasoningEffort !== "none" &&
    supportsAdaptiveThinking(config.model);

  if (thinking) {
    body.thinking = { type: "adaptive" };
  } else {
    // Sampling parameters are rejected outright once thinking is on, so they are
    // omitted rather than sent and ignored.
    body.temperature = config.temperature;
    body.top_p = config.topP;
    if (config.topK !== undefined && config.topK > 0) {
      body.top_k = config.topK;
    }
  }

  if (tools !== undefined && tools.length > 0) {
    body.tools = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }

  return JSON.stringify(body);
}

// ------------------------------------------------------------ stop reasons

export type DoneEvent = Extract<LlmEvent, { type: "done" }>;

/**
 * Maps Anthropic's stop reason onto ours.
 *
 * `refusal` maps to `content_filter`: from the engine's side both mean the model
 * declined, and the recovery is the same. `pause_turn` maps to `tool_calls`
 * because it only occurs with server-side tools, which a voice agent does not use
 * — treating it as completion would drop a reply mid-sentence.
 */
export function mapStopReason(reason: string | null | undefined): DoneEvent {
  switch (reason) {
    case "max_tokens":
      return { type: "done", reason: "length" };
    case "tool_use":
    case "pause_turn":
      return { type: "done", reason: "tool_calls" };
    case "refusal":
      return { type: "done", reason: "content_filter" };
    default:
      return { type: "done", reason: "stop" };
  }
}

// ------------------------------------------------------------ event parsing

/**
 * A tool call being assembled from `input_json_delta` fragments.
 *
 * Keyed by content-block index. Anthropic streams a tool call's JSON as text
 * fragments exactly like OpenAI, but announces the id and name up front in
 * `content_block_start` rather than dribbling them out, so the draft is complete
 * except for its arguments from the first event.
 */
export type ToolBlockDraft = {
  readonly id: string;
  readonly name: string;
  argumentsJson: string;
};

export type ToolBlockAccumulator = Map<number, ToolBlockDraft>;

export function createToolBlockAccumulator(): ToolBlockAccumulator {
  return new Map();
}

/** Finishes a tool block, or returns undefined when the index is not one. */
export function finishToolBlock(
  accumulator: ToolBlockAccumulator,
  index: number,
): LlmToolCall | undefined {
  const draft = accumulator.get(index);
  if (draft === undefined) return undefined;
  accumulator.delete(index);
  return {
    id: draft.id,
    name: draft.name,
    // A no-parameter tool streams no deltas at all, and "" would make the
    // engine's JSON.parse throw on a call that is perfectly valid.
    argumentsJson: draft.argumentsJson === "" ? "{}" : draft.argumentsJson,
  };
}

type UsageDraft = { -readonly [Key in keyof LlmUsage]: LlmUsage[Key] };

/**
 * Accumulates usage across the stream.
 *
 * Anthropic reports input tokens on `message_start` and the final output count on
 * `message_delta`, so neither event alone is enough to cost a turn.
 */
export function createUsageAccumulator(): UsageDraft {
  return { promptTokens: 0, completionTokens: 0 };
}

export type ParsedEvent =
  | { readonly kind: "ignore" }
  | { readonly kind: "event"; readonly event: AnthropicEvent }
  | { readonly kind: "malformed"; readonly cause: unknown };

/**
 * Parses one `data:` payload into a known event.
 *
 * Pure, so the whole event-handling path is testable without a network.
 */
export function parseEvent(payload: string): ParsedEvent {
  if (payload === "") return { kind: "ignore" };

  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  // The discriminant is read before the full schema, so an event type this
  // adapter does not model can be ignored rather than failing the call. Anthropic
  // adds event types over time — `ping` was one — and an adapter that treats a new
  // one as fatal breaks every call the day it ships. A *known* type carrying the
  // wrong shape still has to fail, which is what the second branch covers.
  const discriminant = discriminantSchema.safeParse(json);
  if (discriminant.success && !modelledEventTypes.has(discriminant.data.type)) {
    return { kind: "ignore" };
  }

  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };

  return { kind: "event", event: parsed.data };
}

/** Just the `type` field, to route on before validating the whole event. */
const discriminantSchema = z.object({ type: z.string() });

/** The event types this adapter understands. Anything else is ignored. */
const modelledEventTypes: ReadonlySet<string> = new Set([
  "message_start",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "message_delta",
  "message_stop",
  "ping",
  "error",
]);

// ------------------------------------------------------------------ adapter

export async function* streamMessages(params: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal;
}): AsyncIterable<LlmEvent> {
  const stream = await openEventStream({
    url: params.url,
    headers: params.headers,
    body: params.body,
    signal: params.signal,
    providerId: PROVIDER_ID,
  });

  if (!stream.ok) {
    yield { type: "error", error: stream.error };
    return;
  }

  const toolBlocks = createToolBlockAccumulator();
  const usage = createUsageAccumulator();
  let stopReason: string | null | undefined;
  let sawUsage = false;

  for await (const payload of sseLines(stream.value)) {
    const parsed = parseEvent(payload);
    if (parsed.kind === "ignore") continue;

    if (parsed.kind === "malformed") {
      yield { type: "error", error: schemaError(PROVIDER_ID, "event", parsed.cause) };
      return;
    }

    const event = parsed.event;

    switch (event.type) {
      case "message_start": {
        const reported = event.message.usage;
        if (reported !== undefined) {
          sawUsage = true;
          usage.promptTokens = reported.input_tokens;
          if (reported.output_tokens !== undefined) {
            usage.completionTokens = reported.output_tokens;
          }
          if (reported.cache_read_input_tokens !== undefined) {
            usage.cachedPromptTokens = reported.cache_read_input_tokens;
          }
        }
        break;
      }

      case "content_block_start": {
        if (event.content_block.type === "tool_use") {
          toolBlocks.set(event.index, {
            id: event.content_block.id,
            name: event.content_block.name,
            argumentsJson: "",
          });
        }
        break;
      }

      case "content_block_delta": {
        if (event.delta.type === "text_delta") {
          if (event.delta.text !== "") {
            yield { type: "text_delta", text: event.delta.text };
          }
        } else if (event.delta.type === "input_json_delta") {
          const draft = toolBlocks.get(event.index);
          if (draft !== undefined) {
            draft.argumentsJson += event.delta.partial_json;
          }
        }
        // `thinking_delta` and `signature_delta` are dropped: the caller hears the
        // reply, and reasoning is not part of it.
        break;
      }

      case "content_block_stop": {
        // Emitted as soon as the block closes rather than at the end of the
        // message, so the engine starts a tool call while the model is still
        // writing the next block.
        const call = finishToolBlock(toolBlocks, event.index);
        if (call !== undefined) {
          yield { type: "tool_call", call };
        }
        break;
      }

      case "message_delta": {
        stopReason = event.delta.stop_reason;
        if (event.usage?.output_tokens !== undefined) {
          sawUsage = true;
          usage.completionTokens = event.usage.output_tokens;
        }
        break;
      }

      case "error": {
        yield {
          type: "error",
          error: appError(
            "provider_error",
            `${PROVIDER_ID} failed mid-reply: ${event.error.message}`,
            {
              details: { provider: PROVIDER_ID, kind: event.error.type },
              // `overloaded_error` is the common one and clears on its own.
              retryable: event.error.type !== "invalid_request_error",
            },
          ),
        };
        return;
      }

      case "message_stop":
      case "ping":
        break;
    }
  }

  const done = mapStopReason(stopReason);
  yield sawUsage ? { ...done, usage } : done;
}

export const anthropicLlmAdapter: LlmAdapter = {
  providerId: PROVIDER_ID,

  generate(params: {
    readonly config: LlmConfig;
    readonly credentials: Credentials;
    readonly messages: readonly LlmMessage[];
    readonly tools?: readonly LlmToolDefinition[];
    readonly signal: AbortSignal;
  }): AsyncIterable<LlmEvent> {
    return (async function* stream(): AsyncIterable<LlmEvent> {
      const endpoint = anthropicRestEndpoint(params.credentials);
      if (!endpoint.ok) {
        yield { type: "error", error: endpoint.error };
        return;
      }

      const body =
        params.tools === undefined
          ? buildRequestBody({ config: params.config, messages: params.messages })
          : buildRequestBody({
              config: params.config,
              messages: params.messages,
              tools: params.tools,
            });

      yield* streamMessages({
        url: `${endpoint.value.baseUrl}/messages`,
        headers: { "content-type": "application/json", ...endpoint.value.headers },
        body,
        signal: params.signal,
      });
    })();
  },
};
