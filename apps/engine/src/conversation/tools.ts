import {
  appError,
  jsonValueSchema,
  type AgentConfig,
  type AppError,
  type JsonValue,
  type ToolInvocation,
  type TransferConfig,
} from "@voxai/core";
import type { LlmToolDefinition } from "@voxai/providers";
import { z } from "zod";
import { builtinTools, type CallBuiltinTool, type CallTool } from "./builtin-tools.js";
import { resolveRequest, templateValues } from "./tool-template.js";

/**
 * Executing the tools a model calls mid-conversation.
 *
 * ## The constraint that shapes this file: the caller is on the phone
 *
 * `httpBindingSchema` puts the ceiling at 8 seconds and the default at 5, and explains
 * why: "the caller is on the phone listening to silence". Which makes the timeout the
 * most important behaviour here, and the easy thing to get wrong — an HTTP client
 * without a hard deadline turns one slow endpoint into a caller who says "hello?" and
 * derails the turn.
 *
 * Two consequences run through everything below:
 *
 * - **A timeout is a result, not a throw.** The model gets told the tool timed out and
 *   can say so; a thrown timeout would unwind the turn and leave the caller with silence.
 * - **Every invocation is recorded with its duration**, including the failures.
 *   `toolInvocationSchema` documents `durationMs` as mattering "as much as the result",
 *   because a slow tool is the most common cause of dead air mid-call.
 *
 * ## Why the fetch is injected
 *
 * So the timeout and error mapping are testable without a network. The session passes
 * `globalThis.fetch`; a test passes a fake that hangs, 500s, or returns nonsense.
 */

/**
 * The HTTP call a tool makes, narrowed to what this module uses.
 *
 * Structural rather than `typeof fetch` so a test fake does not have to implement all
 * thirty of `RequestInit`'s fields to satisfy the compiler.
 */
export type ToolFetchInit = {
  method: string;
  headers: Readonly<Record<string, string>>;
  /** Absent for GET, which is why this is assigned rather than spread. */
  body?: string;
  signal: AbortSignal;
};

/** The part of a `Response` this module reads. */
export type ToolResponse = {
  readonly ok: boolean;
  readonly status: number;
  readonly text: () => Promise<string>;
};

export type ToolFetch = (url: string, init: ToolFetchInit) => Promise<ToolResponse>;

/**
 * What executing a tool produced.
 *
 * Always carries an `invocation` — the transcript record, written whether the tool
 * worked or not — plus what to hand back to the model. `outcome` is separate from the
 * invocation because the engine acts on it: `end_call` and `transfer` change the call's
 * state, where an `http` result only becomes another message.
 */
export type ToolOutcome =
  /** A value to return to the model as a `tool` message. */
  | { readonly kind: "result"; readonly content: string }
  /** The model called `end_call`. */
  | { readonly kind: "end_call"; readonly reason: string }
  /** The model called `transfer_call`. */
  | { readonly kind: "transfer"; readonly transfer: TransferConfig }
  /** Keypad tones to send, for an agent navigating an IVR it dialled into. */
  | { readonly kind: "dtmf"; readonly digits: string }
  /** The agent should switch language mid-call. */
  | { readonly kind: "switch_language"; readonly language: string };

export type ToolExecution = {
  readonly invocation: ToolInvocation;
  readonly outcome: ToolOutcome;
};

/**
 * Translates a stored `Tool` into the shape a model's function calling expects.
 *
 * Both variants map identically: the model does not care whether we implement a tool
 * with an HTTP call or ourselves, and telling it would only invite it to reason about
 * our architecture.
 */
export function toolDefinition(tool: CallTool): LlmToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  };
}

/**
 * Parses a model's tool arguments.
 *
 * `LlmToolCall.argumentsJson` is documented as raw JSON text rather than a parsed
 * object, because "models emit malformed JSON often enough that parsing belongs where
 * the failure can be handled". This is that place. A parse failure becomes a `tool`
 * message telling the model its arguments were malformed, which it can usually fix on
 * the next turn — where a throw would end the call over a stray comma.
 *
 * A bare array or scalar is rejected too. Every tool's parameter schema is an object, so
 * anything else means the model misunderstood the tool rather than mistyped a value.
 */
export function parseToolArguments(
  argumentsJson: string,
): Readonly<Record<string, JsonValue>> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argumentsJson === "" ? "{}" : argumentsJson);
  } catch {
    return null;
  }

  // A schema rather than a `typeof` chain, which is what `no-runtime-typeof` is asking
  // for and is the right call regardless: this is a language model's output, the least
  // trustworthy input in the whole pipeline. `z.record` also rejects an array, which a
  // bare `typeof parsed === "object"` would let through.
  const fields = z.record(z.string(), jsonValueSchema).safeParse(parsed);
  return fields.success ? fields.data : null;
}

/**
 * What the model is told when a tool fails.
 *
 * A plain sentence rather than a structured error, because it goes into the
 * conversation as a `tool` message and the model reads it as text. Naming the tool
 * matters: with two tools in flight, an unattributed "it failed" gets reported to the
 * caller against the wrong one.
 */
function failureContent(toolName: string, reason: string): string {
  return `The ${toolName} tool failed: ${reason}`;
}

export type ExecuteToolParams = {
  readonly tool: CallTool;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
  /** The agent's config, which decides what a builtin may do on this call. */
  readonly config: AgentConfig;
  /** The call's prompt variables, merged under the model's arguments. */
  readonly variables: Readonly<Record<string, string>>;
  readonly fetch: ToolFetch;
  /**
   * The call's own signal, so a tool in flight is abandoned when the call ends. Distinct
   * from the per-tool timeout: this fires when there is no longer anyone to tell.
   */
  readonly signal: AbortSignal;
  /** Injected so a test asserts durations exactly rather than sleeping. */
  readonly now?: () => number;
};

/**
 * Executes one tool call.
 *
 * Never throws. Every failure — malformed template, unreachable host, timeout, a
 * response that is not JSON — becomes a `result` outcome carrying a sentence for the
 * model, plus an invocation record with the duration. The model deciding what to say
 * about a failed lookup is strictly better than the engine guessing.
 */
export async function executeTool(params: ExecuteToolParams): Promise<ToolExecution> {
  const clock = params.now ?? Date.now;
  const startedAtMs = clock();
  const { tool, toolArguments } = params;

  if (tool.kind === "builtin") {
    return executeBuiltin(tool, toolArguments, params.config, clock() - startedAtMs);
  }

  const values = templateValues({ variables: params.variables, toolArguments });
  const resolved = resolveRequest(tool.http, values);
  if (!resolved.ok) {
    return {
      invocation: invocationFor({
        toolName: tool.name,
        toolArguments,
        durationMs: clock() - startedAtMs,
        errorMessage: resolved.error.message,
      }),
      outcome: { kind: "result", content: failureContent(tool.name, resolved.error.message) },
    };
  }

  // Two signals, both of which must abort the request: the tool's own deadline, and the
  // call ending. Without the first a slow endpoint holds the turn open past anything the
  // caller will tolerate; without the second a finished call keeps a request in flight
  // against a customer's API.
  const timeout = AbortSignal.timeout(resolved.value.timeoutMs);
  const signal = AbortSignal.any([timeout, params.signal]);

  // Assigned rather than spread conditionally so an absent body stays an absent
  // property: under `exactOptionalPropertyTypes` an explicit `undefined` is a different
  // type from a missing key, and `fetch` treats a present-but-undefined body differently
  // from no body on some runtimes.
  const init: ToolFetchInit = {
    method: resolved.value.method,
    headers: resolved.value.headers,
    signal,
  };
  if (resolved.value.body !== undefined) init.body = resolved.value.body;

  try {
    const response = await params.fetch(resolved.value.url, init);
    const text = await response.text();
    const durationMs = clock() - startedAtMs;

    if (!response.ok) {
      // The customer's own message is the most useful thing the model can work with —
      // "order not found" lets it tell the caller something true. Truncated, because
      // some endpoints return an HTML error page.
      const reason = `it returned ${response.status}. ${summarise(text)}`;
      return {
        invocation: invocationFor({
          toolName: tool.name,
          toolArguments,
          durationMs,
          errorMessage: reason,
        }),
        outcome: { kind: "result", content: failureContent(tool.name, reason) },
      };
    }

    return {
      invocation: invocationFor({
        toolName: tool.name,
        toolArguments,
        durationMs,
        // Stored as a JSON value when it parses, so the transcript UI can render it as a
        // tree, and as a string when it does not. A tool returning plain text is
        // perfectly valid and must not read as a failure.
        result: asJsonValue(text),
      }),
      // The model gets the raw text either way: `LlmMessage.tool.content` is documented
      // as a serialised string, and re-serialising a parsed object would reorder keys for
      // no benefit.
      outcome: { kind: "result", content: text },
    };
  } catch (cause) {
    const durationMs = clock() - startedAtMs;
    const error = fetchFailure(tool.name, resolved.value.timeoutMs, timeout, params.signal, cause);
    return {
      invocation: invocationFor({
        toolName: tool.name,
        toolArguments,
        durationMs,
        errorMessage: error.message,
      }),
      outcome: { kind: "result", content: failureContent(tool.name, error.message) },
    };
  }
}

/**
 * Distinguishes the three ways a tool request can fail to complete.
 *
 * Which one it was decides what the model should say, so they are told apart by asking
 * which signal fired rather than by inspecting the error — `AbortError` looks identical
 * for a timeout and a cancelled call.
 */
function fetchFailure(
  toolName: string,
  timeoutMs: number,
  timeout: AbortSignal,
  callSignal: AbortSignal,
  cause: unknown,
): AppError {
  if (timeout.aborted) {
    return appError("provider_timeout", `it did not respond within ${timeoutMs}ms`, {
      details: { tool: toolName, timeoutMs },
      retryable: true,
    });
  }
  if (callSignal.aborted) {
    // Nobody is listening any more, so this is not retryable and not worth a retry slot.
    return appError("invalid_state", "the call ended before it responded", {
      details: { tool: toolName },
      retryable: false,
    });
  }
  return appError("provider_error", "it could not be reached", {
    details: { tool: toolName },
    // `cause` carries the request URL, which contains substituted values. It stays out
    // of the message and reaches only `logError`, which never reads it.
    retryable: true,
    cause,
  });
}

function summarise(body: string): string {
  const collapsed = body.replace(/\s+/g, " ").trim();
  return collapsed.length > 300 ? `${collapsed.slice(0, 300)}…` : collapsed;
}

/** Parses a tool's response body, or keeps it as a string when it is not JSON. */
function asJsonValue(text: string): JsonValue {
  try {
    // SAFETY: `JSON.parse` returns only JSON values by construction. Validating with
    // `jsonValueSchema` would walk the entire response to prove what the parser
    // guarantees, on every tool call.
    return JSON.parse(text) as JsonValue;
  } catch {
    return text;
  }
}

type InvocationDraft = { -readonly [Key in keyof ToolInvocation]: ToolInvocation[Key] };

/**
 * Builds a `ToolInvocation`.
 *
 * `result` and `errorMessage` are assigned only when present rather than spread
 * conditionally, so an absent one stays an absent property — under
 * `exactOptionalPropertyTypes` an explicit `undefined` is a different type from a
 * missing key, and `toolInvocationSchema` declares both optional.
 */
function invocationFor(params: {
  readonly toolName: string;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
  readonly durationMs: number;
  readonly result?: JsonValue;
  readonly errorMessage?: string;
}): ToolInvocation {
  const invocation: InvocationDraft = {
    toolName: params.toolName,
    arguments: params.toolArguments,
    // Clamped and rounded: the schema requires a non-negative integer, and a clock that
    // steps backwards mid-call would otherwise fail the write and lose the turn.
    durationMs: Math.max(0, Math.round(params.durationMs)),
  };
  if (params.result !== undefined) invocation.result = params.result;
  if (params.errorMessage !== undefined) {
    invocation.errorMessage = params.errorMessage.slice(0, 1000);
  }
  return invocation;
}

/**
 * Runs a platform tool through its entry in `builtinTools`.
 *
 * These need no network: ending and transferring are operations on the telephony leg, and
 * switching language changes what the agent speaks. So they resolve synchronously and the
 * engine acts on the outcome.
 */
function executeBuiltin(
  tool: CallBuiltinTool,
  toolArguments: Readonly<Record<string, JsonValue>>,
  config: AgentConfig,
  durationMs: number,
): ToolExecution {
  const invocation = invocationFor({ toolName: tool.name, toolArguments, durationMs });
  const decision = builtinTools[tool.builtin].handle({ tool, args: toolArguments, config });
  if (decision.ok) return { invocation, outcome: decision.outcome };
  return {
    invocation: { ...invocation, errorMessage: decision.reason },
    outcome: { kind: "result", content: failureContent(tool.name, decision.reason) },
  };
}
