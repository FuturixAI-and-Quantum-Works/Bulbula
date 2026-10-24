import { appError, type LlmConfig, type Result } from "@voxai/core";
import { openEventStream, schemaError, sseLines, SSE_DONE } from "../sse";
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
 * OpenAI Chat Completions, streamed over SSE.
 *
 * Chat Completions rather than the Responses API deliberately. Responses is where
 * OpenAI is adding features, but it keeps server-side conversation state, and a
 * voice agent already owns the transcript — it has to, because the engine rewrites
 * history when a turn is interrupted mid-sentence. Chat Completions is stateless,
 * so what we send is exactly what the model sees.
 *
 * Every OpenAI-compatible provider runs through this file: Groq, OpenRouter,
 * DeepSeek, Mistral, Azure OpenAI, a local Ollama, and the rest differ only in
 * base URL, auth header, and a few request fields. `chatCompletionsAdapter` takes
 * those differences as a spec, and `./openai-compatible.ts` holds one spec per
 * provider.
 */

// -------------------------------------------------------------- wire schemas

/**
 * `nullish` throughout: Sarvam spells a field it has no value for as `null` where OpenAI
 * leaves it out, so an arguments fragment may carry `"id": null`.
 */
const toolCallDeltaSchema = z.object({
  /** Mistral's schema defaults it to 0 and may leave it out. */
  index: z.number().int().nullish(),
  id: z.string().nullish(),
  function: z
    .object({
      name: z.string().nullish(),
      arguments: z.string().nullish(),
    })
    .nullish(),
});

export type ToolCallDelta = z.infer<typeof toolCallDeltaSchema>;

/** `nullish` details because Sarvam sends `prompt_tokens_details: null` on a cache miss. */
const usageSchema = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  prompt_tokens_details: z.object({ cached_tokens: z.number().nullish() }).nullish(),
});

/**
 * One streamed chunk.
 *
 * Everything below `choices` is optional because it genuinely is: the first chunk
 * carries a role and no content, the last carries a finish reason and no delta,
 * and the usage chunk carries no choices at all. A schema that required any of
 * them would reject a perfectly ordinary stream.
 */
const chunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            // Mistral's reasoning models send content as typed chunks rather than a
            // string. Only the `text` chunks are speech; the rest is deliberation.
            content: z
              .union([
                z.string(),
                z.array(z.object({ type: z.string(), text: z.string().optional() })),
              ])
              .nullish(),
            // Sarvam documents `tool_calls` as nullable.
            tool_calls: z.array(toolCallDeltaSchema).nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .optional(),
  usage: usageSchema.nullish(),
  /** Present instead of `choices` when the request fails after the stream opened. */
  error: z.object({ message: z.string(), type: z.string().optional() }).optional(),
});

// -------------------------------------------------------- outbound wire types

/** A tool call as OpenAI expects it echoed back in conversation history. */
type OpenAiToolCall = {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
};

type OpenAiMessage =
  | { readonly role: "system" | "user"; readonly content: string }
  | {
      readonly role: "assistant";
      readonly content: string | null;
      readonly tool_calls?: readonly OpenAiToolCall[];
    }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };

type OpenAiTool = {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    /**
     * The JSON Schema, passed through untouched. Typed off the contract rather
     * than restated, so a change to what a tool may declare cannot leave this
     * adapter silently dropping part of a schema.
     */
    readonly parameters: LlmToolDefinition["parameters"];
  };
};

/**
 * The request body.
 *
 * Named rather than assembled into a loose dictionary so the reasoning-model
 * branches below cannot misspell a parameter. OpenAI ignores unknown fields
 * silently on some endpoints and 400s on others, which makes a typo here either
 * invisible or fatal with nothing in between.
 */
type ChatCompletionRequest = {
  model: string;
  messages: readonly OpenAiMessage[];
  stream: true;
  stream_options?: { include_usage: boolean };
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  /** Null is Sarvam's documented way to switch its default reasoning off. */
  reasoning_effort?: string | null;
  verbosity?: string;
  tools?: readonly OpenAiTool[];
};

// ------------------------------------------------------- tool call assembly

/**
 * A tool call being assembled across chunks.
 *
 * OpenAI streams a tool call's arguments as text fragments over as many chunks as
 * it likes, and correlates them by `index` rather than by id — the id arrives only
 * on the first fragment. So the accumulator is keyed by index, and a later
 * fragment with no id belongs to whatever is already at that index.
 */
export type ToolCallDraft = {
  id: string;
  name: string;
  argumentsJson: string;
};

export type ToolCallAccumulator = Map<number, ToolCallDraft>;

export function createToolCallAccumulator(): ToolCallAccumulator {
  return new Map();
}

/**
 * Which draft a fragment belongs to.
 *
 * The stated index when there is one, else the most recent draft. Either way, a
 * fragment carrying an id other than the one already at that slot is a new call:
 * Mistral and xAI send each call whole, and Mistral's index defaults to 0, so two
 * calls in one turn can both claim slot 0. Merging them would concatenate two
 * argument objects into JSON nobody can parse.
 */
function slotFor(accumulator: ToolCallAccumulator, delta: ToolCallDelta): number {
  const slots = [...accumulator.keys()];
  const nextSlot = slots.length === 0 ? 0 : Math.max(...slots) + 1;
  const claimed = delta.index ?? (slots.length === 0 ? 0 : nextSlot - 1);
  const occupant = accumulator.get(claimed);
  const startsAnotherCall =
    delta.id !== undefined &&
    delta.id !== null &&
    occupant !== undefined &&
    occupant.id !== "" &&
    occupant.id !== delta.id;
  return startsAnotherCall ? nextSlot : claimed;
}

/** Folds one chunk's tool-call deltas into the accumulator. */
export function accumulateToolCalls(
  accumulator: ToolCallAccumulator,
  deltas: readonly ToolCallDelta[],
): void {
  for (const delta of deltas) {
    const slot = slotFor(accumulator, delta);
    const existing = accumulator.get(slot);
    const draft: ToolCallDraft = existing ?? { id: "", name: "", argumentsJson: "" };

    // Each field is only overwritten when present. A fragment carrying just an
    // arguments chunk must not blank out the name that arrived earlier.
    const { id } = delta;
    const name = delta.function?.name;
    const fragment = delta.function?.arguments;
    if (id !== undefined && id !== null) draft.id = id;
    if (name !== undefined && name !== null) draft.name = name;
    if (fragment !== undefined && fragment !== null) draft.argumentsJson += fragment;

    accumulator.set(slot, draft);
  }
}

/**
 * Drains the accumulator into finished calls, in the order the model emitted them.
 *
 * Sorted by index rather than by insertion, because a model calling two tools in
 * one turn can interleave their fragments, and the engine executes them in order.
 *
 * A draft with no name is dropped: it means the stream ended mid-tool-call, and a
 * call with no name cannot be executed. Passing it through would surface as a
 * confusing "unknown tool" error rather than as the truncated reply it is.
 */
export function drainToolCalls(accumulator: ToolCallAccumulator): readonly LlmToolCall[] {
  return [...accumulator.entries()]
    .toSorted(([left], [right]) => left - right)
    .map(([, draft]) => draft)
    .filter((draft) => draft.name !== "")
    .map((draft) => ({
      // A model that never sent an id still needs one the engine can correlate a
      // result against. The name-derived fallback is stable within a turn, which
      // is the only scope an id has to be unique in.
      id: draft.id === "" ? `call_${draft.name}` : draft.id,
      name: draft.name,
      argumentsJson: draft.argumentsJson === "" ? "{}" : draft.argumentsJson,
    }));
}

// ------------------------------------------------------------ finish reasons

export type DoneEvent = Extract<LlmEvent, { type: "done" }>;

/**
 * Maps OpenAI's finish reason onto ours.
 *
 * `function_call` is the pre-2023 spelling and still arrives from some
 * OpenAI-compatible endpoints. An unrecognised reason becomes `stop` rather than
 * an error: the reply itself was fine, and failing a completed turn because the
 * provider added a new terminal state would be worse than treating it as normal
 * completion.
 */
export function mapFinishReason(reason: string | null | undefined): DoneEvent {
  switch (reason) {
    case "length":
      return { type: "done", reason: "length" };
    case "tool_calls":
    case "function_call":
      return { type: "done", reason: "tool_calls" };
    case "content_filter":
      return { type: "done", reason: "content_filter" };
    default:
      return { type: "done", reason: "stop" };
  }
}

type UsageDraft = { -readonly [Key in keyof LlmUsage]: LlmUsage[Key] };

export function mapUsage(usage: z.infer<typeof usageSchema>): LlmUsage {
  const mapped: UsageDraft = {
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
  };
  // Assigned only when reported, so an absent value stays an absent property
  // rather than an explicit `undefined`, which `exactOptionalPropertyTypes`
  // treats as a different type.
  const cached = usage.prompt_tokens_details?.cached_tokens;
  if (cached !== undefined && cached !== null) {
    mapped.cachedPromptTokens = cached;
  }
  return mapped;
}

// ------------------------------------------------------------- chunk parsing

/**
 * What one chunk contained.
 *
 * A parsed value rather than events straight out, because a single chunk can carry
 * both a text delta and a finish reason, and the caller has to emit the tool calls
 * it accumulated between the two.
 */
export type ParsedDelta = {
  readonly kind: "delta";
  readonly text?: string;
  readonly toolCalls?: readonly ToolCallDelta[];
  readonly finishReason?: string | null;
  readonly usage?: LlmUsage;
};

export type ParsedChunk =
  | { readonly kind: "skip" }
  | { readonly kind: "end" }
  | ParsedDelta
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "malformed"; readonly cause: unknown };

type DeltaDraft = { -readonly [Key in keyof ParsedDelta]: ParsedDelta[Key] };

/**
 * Parses one `data:` payload.
 *
 * Pure, so the whole delta and tool-call-assembly path is testable without a
 * network. Returns a `malformed` variant rather than throwing, because one
 * unparseable chunk mid-reply should not unwind a call that is otherwise fine.
 */
export function parseChunk(payload: string): ParsedChunk {
  if (payload === "") return { kind: "skip" };
  if (payload === SSE_DONE) return { kind: "end" };

  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch (cause) {
    return { kind: "malformed", cause };
  }

  const parsed = chunkSchema.safeParse(json);
  if (!parsed.success) return { kind: "malformed", cause: parsed.error };

  if (parsed.data.error !== undefined) {
    return { kind: "error", message: parsed.data.error.message };
  }

  const delta: DeltaDraft = { kind: "delta" };

  // The usage-only chunk has no choices at all, which is why every field here is
  // assigned conditionally rather than read straight through.
  const choice = parsed.data.choices?.[0];
  const content = choice?.delta?.content;
  if (Array.isArray(content)) {
    delta.text = content.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
  } else if (content !== null && content !== undefined) {
    delta.text = content;
  }
  const toolCalls = choice?.delta?.tool_calls;
  if (toolCalls !== undefined && toolCalls !== null) {
    delta.toolCalls = toolCalls;
  }
  if (choice?.finish_reason !== undefined) {
    delta.finishReason = choice.finish_reason;
  }

  const usage = parsed.data.usage;
  if (usage !== null && usage !== undefined) {
    delta.usage = mapUsage(usage);
  }

  return delta;
}

// --------------------------------------------------------- request assembly

/**
 * Whether a model takes the reasoning parameters.
 *
 * Has to be gated rather than sent unconditionally: `reasoning_effort` on a
 * gpt-4.1 is a 400, which fails the whole turn. The reasoning families also reject
 * `temperature` and `top_p` outright and renamed `max_tokens` to
 * `max_completion_tokens`, so this one predicate drives three differences.
 */
export function isReasoningModel(model: string): boolean {
  return /^(gpt-5|o1|o3|o4)/.test(model);
}

/** Translates our message union into OpenAI's wire shape. */
export function toOpenAiMessages(messages: readonly LlmMessage[]): readonly OpenAiMessage[] {
  return messages.map((message): OpenAiMessage => {
    if (message.role === "tool") {
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    }
    if (message.role === "assistant") {
      if (message.toolCalls === undefined) {
        return { role: "assistant", content: message.content };
      }
      return {
        role: "assistant",
        // Null rather than "" when the turn was only tool calls: OpenAI rejects an
        // assistant message carrying both empty content and tool calls.
        content: message.content === "" ? null : message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.argumentsJson },
        })),
      };
    }
    return { role: message.role, content: message.content };
  });
}

export function buildRequestBody(params: {
  readonly config: LlmConfig;
  readonly messages: readonly LlmMessage[];
  readonly tools?: readonly LlmToolDefinition[];
  /** Whether to send `stream_options`. See `ChatCompletionsSpec.requestsStreamUsage`. */
  readonly requestsStreamUsage: boolean;
  /** See `ChatCompletionsSpec.reasoningEffort`. */
  readonly reasoningEffort?: ChatCompletionsSpec["reasoningEffort"] | undefined;
}): string {
  const { config, messages, tools } = params;
  const model = config.model;
  const reasoning = isReasoningModel(model);

  const body: ChatCompletionRequest = {
    model,
    messages: toOpenAiMessages(messages),
    stream: true,
  };

  if (params.requestsStreamUsage) {
    // Without this OpenAI's stream carries no usage at all.
    body.stream_options = { include_usage: true };
  }

  if (reasoning) {
    body.max_completion_tokens = config.maxTokens;
    // Sampling parameters are rejected by the reasoning families rather than
    // ignored, so they are omitted entirely rather than sent at their defaults.
    if (config.reasoningEffort !== undefined) {
      body.reasoning_effort = config.reasoningEffort;
    }
    if (config.verbosity !== undefined) {
      body.verbosity = config.verbosity;
    }
  } else {
    body.max_tokens = config.maxTokens;
    body.temperature = config.temperature;
    body.top_p = config.topP;
    // Sent only when set. Zero is OpenAI's default, so omitting it changes nothing
    // there, and Groq documents both as unsupported by every model it hosts.
    if (config.presencePenalty !== 0) body.presence_penalty = config.presencePenalty;
    if (config.frequencyPenalty !== 0) body.frequency_penalty = config.frequencyPenalty;
    // A provider whose models reason by default unless told not to, such as Sarvam.
    const effort = params.reasoningEffort?.(config.reasoningEffort);
    if (effort !== undefined) body.reasoning_effort = effort;
  }

  if (tools !== undefined && tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }

  return JSON.stringify(body);
}

// ------------------------------------------------------------------ adapter

/**
 * Streams a reply as events.
 *
 * Exported so the OpenAI-compatible providers can reuse it with a different base
 * URL and auth header rather than reimplementing the SSE loop.
 */
export async function* streamChatCompletions(params: {
  readonly providerId: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal;
}): AsyncIterable<LlmEvent> {
  const stream = await openEventStream({
    url: params.url,
    headers: { "content-type": "application/json", ...params.headers },
    body: params.body,
    signal: params.signal,
    providerId: params.providerId,
  });

  if (!stream.ok) {
    yield { type: "error", error: stream.error };
    return;
  }

  const toolCalls = createToolCallAccumulator();
  let usage: LlmUsage | undefined;
  let finishReason: string | null | undefined;
  let flushedToolCalls = false;

  for await (const payload of sseLines(stream.value)) {
    const parsed = parseChunk(payload);

    if (parsed.kind === "skip") continue;
    if (parsed.kind === "end") break;

    if (parsed.kind === "malformed") {
      yield { type: "error", error: schemaError(params.providerId, "chunk", parsed.cause) };
      return;
    }

    if (parsed.kind === "error") {
      yield {
        type: "error",
        error: appError(
          "provider_error",
          `${params.providerId} failed mid-reply: ${parsed.message}`,
          { details: { provider: params.providerId }, retryable: true },
        ),
      };
      return;
    }

    if (parsed.usage !== undefined) usage = parsed.usage;
    // A null never clears a reason already seen: a trailing usage chunk that still
    // carries a choice reports `finish_reason: null`, and the turn did end on tools.
    if (parsed.finishReason !== undefined && parsed.finishReason !== null) {
      finishReason = parsed.finishReason;
    }

    if (parsed.text !== undefined && parsed.text !== "") {
      yield { type: "text_delta", text: parsed.text };
    }
    if (parsed.toolCalls !== undefined) {
      accumulateToolCalls(toolCalls, parsed.toolCalls);
    }

    // Tool calls are flushed at the finish reason rather than at the end of the
    // stream, because the usage chunk arrives *after* it and the engine should be
    // executing tools while that last frame is still in flight.
    if (finishReason !== null && finishReason !== undefined && !flushedToolCalls) {
      flushedToolCalls = true;
      for (const call of drainToolCalls(toolCalls)) {
        yield { type: "tool_call", call };
      }
    }
  }

  // Emitted after the loop so the usage chunk, which follows the finish reason, is
  // included. A `done` without usage means the call is costed at zero.
  const done = mapFinishReason(finishReason);
  yield usage === undefined ? done : { ...done, usage };
}

/**
 * Where a Chat Completions server lives and how to authenticate to it, resolved
 * from a stored credential.
 */
export type ChatCompletionsEndpoint = {
  /** Up to and including the version segment, with no trailing slash. */
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
};

/** One provider that speaks Chat Completions. */
export type ChatCompletionsSpec = {
  readonly providerId: string;
  readonly endpoint: (credentials: Credentials) => Result<ChatCompletionsEndpoint>;
  /**
   * Whether to send `stream_options: { include_usage: true }`. OpenAI reports no
   * usage without it, while Mistral's API reference documents no such field;
   * Mistral reports usage on its last chunk regardless.
   */
  readonly requestsStreamUsage: boolean;
  /**
   * The `reasoning_effort` to send for the agent's setting: a value, null for off, or
   * undefined to leave the field out. Only for providers that reason by default and
   * take the field on every model, since sending it elsewhere fails the request.
   */
  readonly reasoningEffort?:
    ((effort: LlmConfig["reasoningEffort"]) => string | null | undefined) | undefined;
};

/** An adapter for any provider that speaks Chat Completions. */
export function chatCompletionsAdapter(spec: ChatCompletionsSpec): LlmAdapter {
  return {
    providerId: spec.providerId,

    generate(params: {
      readonly config: LlmConfig;
      readonly credentials: Credentials;
      readonly messages: readonly LlmMessage[];
      readonly tools?: readonly LlmToolDefinition[];
      readonly signal: AbortSignal;
    }): AsyncIterable<LlmEvent> {
      // An async generator so a missing credential is an `error` event rather than a
      // rejected promise: `generate` returns a stream, not a `Result`, and the engine
      // handles a bad key the same way as any other stream failure.
      return (async function* stream(): AsyncIterable<LlmEvent> {
        const endpoint = spec.endpoint(params.credentials);
        if (!endpoint.ok) {
          yield { type: "error", error: endpoint.error };
          return;
        }

        const request = {
          config: params.config,
          messages: params.messages,
          requestsStreamUsage: spec.requestsStreamUsage,
          reasoningEffort: spec.reasoningEffort,
        };
        const body = buildRequestBody(
          params.tools === undefined ? request : { ...request, tools: params.tools },
        );

        yield* streamChatCompletions({
          providerId: spec.providerId,
          url: `${endpoint.value.baseUrl}/chat/completions`,
          headers: endpoint.value.headers,
          body,
          signal: params.signal,
        });
      })();
    },
  };
}
