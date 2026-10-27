import {
  appError,
  jsonValueSchema,
  type AgentConfig,
  type AppError,
  type JsonValue,
  type Result,
  type ToolInvocation,
  type TransferConfig,
} from "@voxai/core";
import type {
  CalendarBooking,
  LlmToolDefinition,
  McpToolResult,
  WebSearchResult,
} from "@voxai/providers";
import {
  availabilityRange,
  availabilityText,
  parseBookingArguments,
  spokenTime,
} from "./calendar-tools.js";
import { z } from "zod";
import {
  builtinTools,
  type CallBuiltinTool,
  type CallTool,
  type McpCallTool,
} from "./builtin-tools.js";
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

/**
 * What the network tools other than HTTP run through, injected by the session so they are
 * testable and so a call's own connections and keys are used. Absent on a call whose agent
 * has neither turned on, where such a tool is never offered.
 */
export type ToolRuntime = {
  readonly webSearch?: (params: {
    readonly query: string;
    readonly timeoutMs: number;
    readonly signal: AbortSignal;
  }) => Promise<Result<readonly WebSearchResult[]>>;
  readonly mcp?: (params: {
    readonly serverId: string;
    readonly name: string;
    readonly args: Readonly<Record<string, JsonValue>>;
    readonly timeoutMs: number;
    readonly signal: AbortSignal;
  }) => Promise<Result<McpToolResult>>;
  /** The agent's calendar, with its event type and time zone already bound. */
  readonly calendar?: {
    readonly timeZone: string;
    /**
     * The number of the person on the other end, kept on a booking whose caller gave no
     * other. Absent on a browser call.
     */
    readonly callerPhone?: string;
    readonly availableTimes: (params: {
      readonly fromDate: string;
      readonly toDate: string;
      readonly timeoutMs: number;
      readonly signal: AbortSignal;
    }) => Promise<Result<readonly string[]>>;
    readonly book: (params: {
      readonly start: string;
      readonly attendee: BookingAttendee;
      readonly notes?: string;
      readonly timeoutMs: number;
      readonly signal: AbortSignal;
    }) => Promise<Result<CalendarBooking>>;
  };
};

/** Who a booking is for. The calendar's time zone is added where the calendar is bound. */
export type BookingAttendee = {
  readonly name: string;
  /** Absent when the caller gave none; a calendar that needs one says so. */
  readonly email?: string;
  readonly phone?: string;
};

type BookingAttendeeDraft = { -readonly [Key in keyof BookingAttendee]: BookingAttendee[Key] };

/** How long a calendar call may take: as an MCP tool, the caller is waiting. */
const CALENDAR_TIMEOUT_MS = 8_000;

/**
 * How long an MCP tool may take: the same ceiling an HTTP tool has, for the same reason —
 * the caller is listening to silence.
 */
const MCP_TOOL_TIMEOUT_MS = 8_000;

/** How long a web search may take. Searches are fast or broken; past this they are broken. */
const WEB_SEARCH_TIMEOUT_MS = 5_000;

/** Results per search. Three is plenty to answer from, and each one is read in full. */
export const WEB_SEARCH_RESULTS = 3;

/**
 * Sent after the results, the last thing the model reads before it answers. On the first
 * live call the agent gave the founders' ages, which no result contained, after reading
 * that one was "a second-year student".
 */
export const SEARCH_RESULT_REMINDER =
  "Answer only from these results. If they do not say, tell the caller you could not find it rather than guessing.";

/**
 * The most of a tool's result the model is given. A server may return a whole document,
 * and the model reads every character before it can speak, so a long result is seconds of
 * silence for detail no caller will hear.
 */
const MAX_RESULT_CHARACTERS = 3_000;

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
  /** Web search and MCP, for a call that offers them. */
  readonly runtime?: ToolRuntime;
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

  if (tool.kind === "mcp") {
    return executeMcp({
      tool,
      toolArguments,
      runtime: params.runtime,
      signal: params.signal,
      clock,
    });
  }

  const search = params.runtime?.webSearch;
  if (tool.kind === "builtin" && tool.builtin === "web_search" && search !== undefined) {
    return executeWebSearch({ tool, toolArguments, search, signal: params.signal, clock });
  }

  const calendar = params.runtime?.calendar;
  if (
    tool.kind === "builtin" &&
    (tool.builtin === "check_availability" || tool.builtin === "book_appointment") &&
    calendar !== undefined
  ) {
    return executeCalendarTool({ tool, toolArguments, calendar, signal: params.signal, clock });
  }

  if (tool.kind === "builtin") {
    return executeBuiltin(tool, toolArguments, params.config, clock() - startedAtMs);
  }

  const values = templateValues({ variables: params.variables, toolArguments });
  const resolved = resolveRequest(tool.http, values, toolArguments);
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

/** A result cut to what the model should read, marked so it knows there was more. */
function capped(text: string): string {
  return text.length <= MAX_RESULT_CHARACTERS
    ? text
    : `${text.slice(0, MAX_RESULT_CHARACTERS)}… (cut short)`;
}

/** A failed lookup, as both the transcript and the model see it. */
function failedLookup(params: {
  readonly tool: CallTool;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
  readonly durationMs: number;
  readonly reason: string;
}): ToolExecution {
  return {
    invocation: invocationFor({
      toolName: params.tool.name,
      toolArguments: params.toolArguments,
      durationMs: params.durationMs,
      errorMessage: params.reason,
    }),
    outcome: { kind: "result", content: failureContent(params.tool.name, params.reason) },
  };
}

/**
 * Calls a tool on an MCP server.
 *
 * A server's own failure (`isError`) is handed to the model as the tool failing, with the
 * server's text, which usually says why: "order not found" is something the agent can tell
 * the caller.
 */
async function executeMcp(params: {
  readonly tool: McpCallTool;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
  readonly runtime: ToolRuntime | undefined;
  readonly signal: AbortSignal;
  readonly clock: () => number;
}): Promise<ToolExecution> {
  const { tool, toolArguments, clock } = params;
  const startedAtMs = clock();
  const mcp = params.runtime?.mcp;
  if (mcp === undefined) {
    return failedLookup({
      tool,
      toolArguments,
      durationMs: 0,
      reason: "its server is not connected",
    });
  }

  const called = await mcp({
    serverId: tool.serverId,
    name: tool.remoteName,
    args: toolArguments,
    timeoutMs: MCP_TOOL_TIMEOUT_MS,
    signal: params.signal,
  });
  const durationMs = clock() - startedAtMs;

  if (!called.ok) {
    return failedLookup({ tool, toolArguments, durationMs, reason: called.error.message });
  }
  if (called.value.isError) {
    return failedLookup({
      tool,
      toolArguments,
      durationMs,
      reason: summarise(called.value.text) || "the server reported an error",
    });
  }

  const content = capped(
    called.value.text === "" ? "The tool returned nothing." : called.value.text,
  );
  return {
    invocation: invocationFor({
      toolName: tool.name,
      toolArguments,
      durationMs,
      result: asJsonValue(content),
    }),
    outcome: { kind: "result", content },
  };
}

/**
 * Searches the web.
 *
 * The results go to the model as a short numbered list rather than JSON, because the model
 * reads them to speak from them, and a list of titles, dates and snippets is the least it
 * needs to do that.
 */
async function executeWebSearch(params: {
  readonly tool: CallTool;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
  readonly search: NonNullable<ToolRuntime["webSearch"]>;
  readonly signal: AbortSignal;
  readonly clock: () => number;
}): Promise<ToolExecution> {
  const { tool, toolArguments, clock } = params;
  const startedAtMs = clock();

  const query = z.string().trim().min(1).safeParse(toolArguments["query"]);
  if (!query.success) {
    return failedLookup({
      tool,
      toolArguments,
      durationMs: 0,
      reason: "no search query was given",
    });
  }

  const found = await params.search({
    query: query.data,
    timeoutMs: WEB_SEARCH_TIMEOUT_MS,
    signal: params.signal,
  });
  const durationMs = clock() - startedAtMs;
  if (!found.ok) {
    return failedLookup({ tool, toolArguments, durationMs, reason: found.error.message });
  }

  const content =
    found.value.length === 0
      ? "The search found nothing. Say you could not find it rather than guessing."
      : `${capped(
          found.value
            .map((result, index) => {
              const date =
                result.publishedDate === undefined ? "" : ` (${result.publishedDate.slice(0, 10)})`;
              return `${index + 1}. ${result.title}${date}: ${result.snippet}`;
            })
            .join("\n"),
        )}\n${SEARCH_RESULT_REMINDER}`;

  return {
    invocation: invocationFor({
      toolName: tool.name,
      toolArguments,
      durationMs,
      result: found.value.map((result) => ({
        title: result.title,
        url: result.url,
        snippet: result.snippet,
      })),
    }),
    outcome: { kind: "result", content },
  };
}

/**
 * Checks free times in, or books into, the agent's calendar.
 *
 * Availability comes back as times the caller can hear, each with the exact value to
 * book it with. A booking's arguments are checked first, and a problem is told to the
 * model as something to ask the caller again, rather than sent to the provider to refuse.
 */
async function executeCalendarTool(params: {
  readonly tool: CallBuiltinTool;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
  readonly calendar: NonNullable<ToolRuntime["calendar"]>;
  readonly signal: AbortSignal;
  readonly clock: () => number;
}): Promise<ToolExecution> {
  const { tool, toolArguments, calendar, clock } = params;
  const startedAtMs = clock();
  const now = new Date();

  if (tool.builtin === "check_availability") {
    const range = availabilityRange(toolArguments, calendar.timeZone, now);
    const found = await calendar.availableTimes({
      ...range,
      timeoutMs: CALENDAR_TIMEOUT_MS,
      signal: params.signal,
    });
    const durationMs = clock() - startedAtMs;
    if (!found.ok)
      return failedLookup({ tool, toolArguments, durationMs, reason: found.error.message });
    const content = availabilityText(found.value, calendar.timeZone, range);
    return {
      invocation: invocationFor({
        toolName: tool.name,
        toolArguments,
        durationMs,
        result: content,
      }),
      outcome: { kind: "result", content },
    };
  }

  const booking = parseBookingArguments(toolArguments, now);
  if (!booking.ok) {
    return failedLookup({ tool, toolArguments, durationMs: 0, reason: booking.reason });
  }
  const attendee: BookingAttendeeDraft = { name: booking.value.name };
  if (booking.value.email !== undefined) attendee.email = booking.value.email;
  // The number they are calling from unless they gave another, so the clinic can always
  // ring back. The first booking call lost it: the model had passed it without a "+".
  const phone = booking.value.phone ?? calendar.callerPhone;
  if (phone !== undefined) attendee.phone = phone;
  const request: Parameters<NonNullable<ToolRuntime["calendar"]>["book"]>[0] =
    booking.value.notes === undefined
      ? {
          start: booking.value.start,
          attendee,
          timeoutMs: CALENDAR_TIMEOUT_MS,
          signal: params.signal,
        }
      : {
          start: booking.value.start,
          attendee,
          notes: booking.value.notes,
          timeoutMs: CALENDAR_TIMEOUT_MS,
          signal: params.signal,
        };
  const booked = await calendar.book(request);
  const durationMs = clock() - startedAtMs;
  if (!booked.ok)
    return failedLookup({ tool, toolArguments, durationMs, reason: booked.error.message });

  const content =
    `Booked for ${spokenTime(booked.value.start, calendar.timeZone)} (${calendar.timeZone}).` +
    (booking.value.email === undefined
      ? ""
      : ` A confirmation goes to ${booking.value.email}.`) +
    (booked.value.link === undefined ? "" : ` Meeting link: ${booked.value.link}`);
  return {
    invocation: invocationFor({ toolName: tool.name, toolArguments, durationMs, result: content }),
    outcome: { kind: "result", content },
  };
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
