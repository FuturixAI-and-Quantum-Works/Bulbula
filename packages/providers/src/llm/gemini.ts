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
 * Google Gemini, streamed over the `streamGenerateContent` endpoint.
 *
 * Three ways Gemini differs from the other two providers, each of which changes the
 * shape of this file:
 *
 * **Roles are `user` and `model`, and there is no system role.** The system prompt
 * goes in a separate `systemInstruction` field, like Anthropic. A `system` turn sent
 * inside `contents` is rejected.
 *
 * **Tool results are a `functionResponse` part in a `user` turn**, and the response
 * body must be an object rather than a string — Gemini rejects a bare string.
 *
 * **The stream is a JSON array, not discrete events.** With `alt=sse` Gemini frames
 * it as SSE, which is what this adapter asks for; without that parameter the
 * response is one enormous JSON array that cannot be read incrementally, and the
 * whole latency benefit of streaming is lost.
 */

const PROVIDER_ID = "google";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Gemini's REST base URL and the header that authenticates against it.
 *
 * The one implementation of Gemini's REST auth, shared by the streaming request and
 * the credential probe. `providerId` names the provider in a missing-key error:
 * `"google"` for the LLM, `"gemini"` for live transcription.
 */
export function geminiRestEndpoint(
  credentials: Credentials,
  providerId: string,
): Result<RestEndpoint> {
  const apiKey = requireCredential(credentials, providerId, "apiKey");
  if (!apiKey.ok) return apiKey;
  return ok({
    baseUrl: BASE_URL,
    // A header rather than the `?key=` query parameter every Gemini example uses, so
    // the key stays out of any URL that might be logged.
    headers: { "x-goog-api-key": apiKey.value },
  });
}

/**
 * Gemini, for both the LLM and the live transcription path: the model list, which is
 * free and needs the key.
 */
export function geminiCredentialProbe(providerId: string): CredentialProbe {
  return endpointProbe({
    providerId,
    endpoint: (credentials) => geminiRestEndpoint(credentials, providerId),
    path: "/models",
  });
}

// -------------------------------------------------------------- wire schemas

const functionCallSchema = z.object({
  name: z.string(),
  args: jsonValueSchema.optional(),
});

const partSchema = z.object({
  text: z.string().optional(),
  functionCall: functionCallSchema.optional(),
  /** Marks a reasoning part, which is dropped rather than spoken. */
  thought: z.boolean().optional(),
});

const chunkSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(partSchema).optional() }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      cachedContentTokenCount: z.number().optional(),
    })
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  error: z.object({ message: z.string(), status: z.string().optional() }).optional(),
});

// -------------------------------------------------------- outbound wire types

type GeminiPart =
  | { readonly text: string }
  | { readonly functionCall: { readonly name: string; readonly args: JsonValue } }
  | {
      readonly functionResponse: {
        readonly name: string;
        /** Must be an object; Gemini rejects a bare string here. */
        readonly response: JsonValue;
      };
    };

type GeminiContent = {
  readonly role: "user" | "model";
  readonly parts: readonly GeminiPart[];
};

type GenerateContentRequest = {
  contents: readonly GeminiContent[];
  systemInstruction?: { readonly parts: readonly { readonly text: string }[] };
  generationConfig: {
    maxOutputTokens: number;
    temperature: number;
    topP: number;
    topK?: number;
    presencePenalty?: number;
    frequencyPenalty?: number;
    thinkingConfig?: { readonly thinkingBudget: number };
  };
  tools?: readonly { readonly functionDeclarations: readonly GeminiFunctionDeclaration[] }[];
};

type GeminiFunctionDeclaration = {
  readonly name: string;
  readonly description: string;
  readonly parameters: LlmToolDefinition["parameters"];
};

// ---------------------------------------------------------- message mapping

/** Our messages split into Gemini's contents-plus-instruction shape. */
export type GeminiRequestContents = {
  readonly systemInstruction: string;
  readonly contents: readonly GeminiContent[];
};

/**
 * Translates our message union into Gemini's.
 *
 * Consecutive same-role turns are merged. Gemini tolerates alternating violations
 * on some models and errors on others, and merging is correct in either case: two
 * adjacent user turns are one turn as far as the model is concerned.
 */
export function toGeminiContents(messages: readonly LlmMessage[]): GeminiRequestContents {
  const systemParts: string[] = [];
  const contents: { role: "user" | "model"; parts: GeminiPart[] }[] = [];

  const push = (role: "user" | "model", part: GeminiPart): void => {
    const last = contents.at(-1);
    if (last?.role === role) {
      last.parts.push(part);
      return;
    }
    contents.push({ role, parts: [part] });
  };

  for (const message of messages) {
    if (message.role === "system") {
      systemParts.push(message.content);
      continue;
    }

    if (message.role === "tool") {
      push("user", {
        functionResponse: {
          // Correlated by tool *name*, not by call id: Gemini's function calls carry
          // no id at all. Two parallel calls to the same tool are therefore
          // indistinguishable on the replay, which is a Gemini limitation rather
          // than something this adapter can fix.
          name: message.toolName,
          response: wrapToolResult(message.content),
        },
      });
      continue;
    }

    if (message.role === "assistant") {
      if (message.content !== "") {
        push("model", { text: message.content });
      }
      for (const call of message.toolCalls ?? []) {
        push("model", {
          functionCall: { name: call.name, args: parseArgumentsOrEmpty(call.argumentsJson) },
        });
      }
      continue;
    }

    push("user", { text: message.content });
  }

  return { systemInstruction: systemParts.join("\n\n"), contents };
}

/**
 * Wraps a tool result for Gemini's `response` field.
 *
 * Gemini requires an object. A tool returning a JSON object is passed through; a
 * tool returning a bare string or number is wrapped, because sending the scalar
 * directly is a 400 that reads like a schema problem in the tool definition.
 */
export function wrapToolResult(content: string): JsonValue {
  // A record schema rather than a `typeof` check: this establishes the contract
  // Gemini requires (a JSON object) instead of narrowing a representation, and the
  // array case falls out for free since Zod rejects it here.
  const asObject = z.record(z.string(), jsonValueSchema).safeParse(parseJsonValue(content));
  if (asObject.success) return asObject.data;

  return { result: parseJsonValue(content) ?? content };
}

/** Parses tool arguments for replay, falling back to an empty object. */
function parseArgumentsOrEmpty(argumentsJson: string): JsonValue {
  return parseJsonValue(argumentsJson) ?? {};
}

/** JSON.parse validated into a `JsonValue`, or undefined when it is neither. */
function parseJsonValue(text: string): JsonValue | undefined {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    // A model emitting invalid JSON, or a tool returning plain prose, are both
    // ordinary rather than exceptional.
    return undefined;
  }
  const parsed = jsonValueSchema.safeParse(decoded);
  return parsed.success ? parsed.data : undefined;
}

// -------------------------------------------------------- request assembly

/** Whether the model exposes a thinking budget. */
export function supportsThinkingBudget(model: string): boolean {
  return /^gemini-(2\.5|3)/.test(model);
}

/**
 * Maps our reasoning effort onto a thinking token budget.
 *
 * Gemini takes a token count rather than a level, and `0` disables thinking
 * outright. The values are deliberately small: anything above a couple of hundred
 * tokens costs more latency than a phone call can absorb.
 */
export function thinkingBudgetFor(effort: NonNullable<LlmConfig["reasoningEffort"]>): number {
  switch (effort) {
    case "none":
      return 0;
    case "minimal":
      return 128;
    case "low":
      return 512;
    case "medium":
      return 2048;
    case "high":
      return 8192;
  }
}

export function buildRequestBody(params: {
  readonly config: LlmConfig;
  readonly messages: readonly LlmMessage[];
  readonly tools?: readonly LlmToolDefinition[];
}): string {
  const { config, messages, tools } = params;
  const { systemInstruction, contents } = toGeminiContents(messages);

  const body: GenerateContentRequest = {
    contents,
    generationConfig: {
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
      topP: config.topP,
    },
  };

  if (systemInstruction !== "") {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }
  if (config.topK !== undefined && config.topK > 0) {
    body.generationConfig.topK = config.topK;
  }
  if (config.presencePenalty !== 0) {
    body.generationConfig.presencePenalty = config.presencePenalty;
  }
  if (config.frequencyPenalty !== 0) {
    body.generationConfig.frequencyPenalty = config.frequencyPenalty;
  }

  // Sent even for `none`, because a budget of 0 is how thinking is switched off —
  // and on a 2.5 model it is on by default, which silently adds latency to every
  // turn of a voice call.
  if (config.reasoningEffort !== undefined && supportsThinkingBudget(config.model)) {
    body.generationConfig.thinkingConfig = {
      thinkingBudget: thinkingBudgetFor(config.reasoningEffort),
    };
  }

  if (tools !== undefined && tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
      },
    ];
  }

  return JSON.stringify(body);
}

// ------------------------------------------------------------ finish reasons

export type DoneEvent = Extract<LlmEvent, { type: "done" }>;

/**
 * Maps Gemini's finish reason onto ours.
 *
 * Gemini has several distinct safety outcomes — `SAFETY`, `PROHIBITED_CONTENT`,
 * `BLOCKLIST`, `SPII`, `RECITATION` — and they all mean the same thing to the
 * engine: the model declined and the reply cannot be used.
 */
export function mapFinishReason(reason: string | undefined): DoneEvent {
  switch (reason) {
    case "MAX_TOKENS":
      return { type: "done", reason: "length" };
    case "SAFETY":
    case "PROHIBITED_CONTENT":
    case "BLOCKLIST":
    case "SPII":
    case "RECITATION":
      return { type: "done", reason: "content_filter" };
    default:
      return { type: "done", reason: "stop" };
  }
}

type UsageDraft = { -readonly [Key in keyof LlmUsage]: LlmUsage[Key] };

/**
 * Gemini's usage block.
 *
 * Every field explicitly nullable rather than optional, because Gemini omits them
 * on the early chunks of a stream and the schema's inferred type carries
 * `undefined` under `exactOptionalPropertyTypes`.
 */
export type GeminiUsageMetadata = {
  readonly promptTokenCount?: number | undefined;
  readonly candidatesTokenCount?: number | undefined;
  readonly cachedContentTokenCount?: number | undefined;
};

export function mapUsage(metadata: GeminiUsageMetadata): LlmUsage {
  const usage: UsageDraft = {
    // Both default to 0 rather than being left absent: the fields are required on
    // `LlmUsage`, and Gemini omits them on early chunks before any tokens exist.
    promptTokens: metadata.promptTokenCount ?? 0,
    completionTokens: metadata.candidatesTokenCount ?? 0,
  };
  if (metadata.cachedContentTokenCount !== undefined) {
    usage.cachedPromptTokens = metadata.cachedContentTokenCount;
  }
  return usage;
}

// ------------------------------------------------------------- chunk parsing

export type ParsedChunk =
  | { readonly kind: "skip" }
  | {
      readonly kind: "delta";
      readonly text?: string;
      readonly toolCalls?: readonly LlmToolCall[];
      readonly finishReason?: string;
      readonly usage?: LlmUsage;
    }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "malformed"; readonly cause: unknown };

type DeltaDraft = {
  kind: "delta";
  text?: string;
  toolCalls?: readonly LlmToolCall[];
  finishReason?: string;
  usage?: LlmUsage;
};

/**
 * Parses one SSE payload.
 *
 * Pure, so the delta and tool-call path is testable without a network. Gemini emits
 * a complete `functionCall` in a single part rather than streaming its arguments,
 * so there is no cross-chunk assembly here — unlike OpenAI and Anthropic.
 */
export function parseChunk(payload: string): ParsedChunk {
  if (payload === "") return { kind: "skip" };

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

  // A prompt refused before generation started reports here rather than as a
  // finish reason, and carries no candidate at all.
  const blockReason = parsed.data.promptFeedback?.blockReason;
  if (blockReason !== undefined) {
    return { kind: "delta", finishReason: "SAFETY" };
  }

  const delta: DeltaDraft = { kind: "delta" };
  const candidate = parsed.data.candidates?.[0];

  const texts: string[] = [];
  const calls: LlmToolCall[] = [];

  for (const part of candidate?.content?.parts ?? []) {
    // A thought part is reasoning, not speech. Forwarding it would have the agent
    // read its own deliberation aloud.
    if (part.thought === true) continue;

    if (part.text !== undefined && part.text !== "") {
      texts.push(part.text);
    }
    if (part.functionCall !== undefined) {
      calls.push({
        // Gemini sends no call id, so one is derived from the name. Stable within a
        // turn, which is the only scope an id has to be unique in.
        id: `call_${part.functionCall.name}`,
        name: part.functionCall.name,
        argumentsJson: JSON.stringify(part.functionCall.args ?? {}),
      });
    }
  }

  if (texts.length > 0) delta.text = texts.join("");
  if (calls.length > 0) delta.toolCalls = calls;
  if (candidate?.finishReason !== undefined) delta.finishReason = candidate.finishReason;
  if (parsed.data.usageMetadata !== undefined) {
    delta.usage = mapUsage(parsed.data.usageMetadata);
  }

  return delta;
}

// ------------------------------------------------------------------ adapter

export const geminiLlmAdapter: LlmAdapter = {
  providerId: PROVIDER_ID,

  generate(params: {
    readonly config: LlmConfig;
    readonly credentials: Credentials;
    readonly messages: readonly LlmMessage[];
    readonly tools?: readonly LlmToolDefinition[];
    readonly signal: AbortSignal;
  }): AsyncIterable<LlmEvent> {
    return (async function* generateEvents(): AsyncIterable<LlmEvent> {
      const endpoint = geminiRestEndpoint(params.credentials, PROVIDER_ID);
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

      // `alt=sse` is what makes this streamable. Without it Gemini returns one large
      // JSON array that cannot be read until complete, which loses the entire
      // latency benefit of streaming.
      const url = `${endpoint.value.baseUrl}/models/${encodeURIComponent(params.config.model)}:streamGenerateContent?alt=sse`;

      const stream = await openEventStream({
        url,
        headers: { "content-type": "application/json", ...endpoint.value.headers },
        body,
        signal: params.signal,
        providerId: PROVIDER_ID,
      });

      if (!stream.ok) {
        yield { type: "error", error: stream.error };
        return;
      }

      let usage: LlmUsage | undefined;
      let finishReason: string | undefined;

      for await (const payload of sseLines(stream.value)) {
        const parsed = parseChunk(payload);

        if (parsed.kind === "skip") continue;

        if (parsed.kind === "malformed") {
          yield { type: "error", error: schemaError(PROVIDER_ID, "chunk", parsed.cause) };
          return;
        }

        if (parsed.kind === "error") {
          yield {
            type: "error",
            error: appError("provider_error", `Gemini failed mid-reply: ${parsed.message}`, {
              details: { provider: PROVIDER_ID },
              retryable: true,
            }),
          };
          return;
        }

        if (parsed.usage !== undefined) usage = parsed.usage;
        if (parsed.finishReason !== undefined) finishReason = parsed.finishReason;

        if (parsed.text !== undefined) {
          yield { type: "text_delta", text: parsed.text };
        }
        for (const call of parsed.toolCalls ?? []) {
          yield { type: "tool_call", call };
        }
      }

      const done = mapFinishReason(finishReason);
      yield usage === undefined ? done : { ...done, usage };
    })();
  },
};
