import { appError, err, ok, type AppError, type Result } from "@voxai/core";
import { z } from "zod";

/**
 * Server-sent events framing, shared by every streaming LLM provider.
 *
 * All three of OpenAI, Anthropic, and Gemini stream over SSE, and all three are
 * framed identically even though their payloads differ entirely. The framing is
 * where the subtle bug lives: a `data:` line is not guaranteed to arrive in one
 * TCP read, so a decoder that parses whatever each chunk contains truncates JSON
 * at a packet boundary. That shows up as a tool call with malformed arguments
 * roughly one turn in a hundred, which is indistinguishable from the model
 * emitting bad JSON — so it gets blamed on the model and never fixed.
 *
 * Holding a buffer across chunks and only emitting complete lines fixes it once
 * for every provider.
 */

/** The sentinel OpenAI and its clones send to mean "no more events". */
export const SSE_DONE = "[DONE]";

/**
 * Splits a byte stream into SSE `data:` payloads.
 *
 * Yields the raw text after `data:`, without parsing it: each provider's payload
 * schema is its own business, and a shared parse step would need a union of all
 * of them.
 *
 * Comment lines (`:`) and the other SSE fields (`event:`, `id:`, `retry:`) are
 * dropped. Anthropic sends `event:` before every `data:`, but its payloads also
 * carry their own `type` field, so the event name is redundant and reading only
 * `data:` keeps this decoder provider-agnostic.
 */
export async function* sseLines(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      // `stream: true` so a multi-byte UTF-8 character split across two chunks is
      // held rather than replaced with U+FFFD. A caller's name in a tool result
      // is enough to hit this.
      buffer += decoder.decode(value, { stream: true });

      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);

        if (line.startsWith("data:")) {
          // One optional space after the colon, per the SSE spec. Slicing a fixed
          // 6 characters instead eats the first character of a payload from a
          // provider that omits it.
          yield line.slice(5).trimStart();
        }
        newline = buffer.indexOf("\n");
      }
    }

    // A provider that ends the stream without a trailing newline leaves the last
    // event in the buffer. OpenAI always sends one; not every OpenAI-compatible
    // endpoint does, and dropping it loses the `done` event with the usage on it.
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      yield tail.slice(5).trimStart();
    }
  } finally {
    // Releases the socket even when the consumer breaks out early, which is the
    // barge-in path: the engine stops iterating the moment the caller interrupts.
    reader.releaseLock();
  }
}

/**
 * Opens a streaming provider request.
 *
 * Separate from `providerFetch` because that reads the whole body to give a good
 * error message, which for a stream would mean waiting for generation to finish
 * before yielding the first token. Here the body stays unread on success and is
 * only drained on failure, where it holds the provider's explanation.
 *
 * No timeout on the request itself. A generation legitimately runs for the length
 * of a turn, and the caller's `AbortSignal` — the call ending, or a barge-in — is
 * the bound that matters.
 */
export async function openEventStream(request: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal;
  readonly providerId: string;
}): Promise<Result<ReadableStream<Uint8Array>>> {
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      signal: request.signal,
    });
  } catch (cause) {
    // An abort lands here too. It is not a provider failure — the call ended — so
    // it is reported as non-retryable to keep it out of the retry queue.
    if (request.signal.aborted) {
      return err(
        appError("provider_error", `${request.providerId} request was cancelled.`, {
          details: { provider: request.providerId },
          retryable: false,
        }),
      );
    }
    return err(
      appError(
        "provider_error",
        `Could not reach ${request.providerId}. Check the service's status page.`,
        { details: { provider: request.providerId }, retryable: true, cause },
      ),
    );
  }

  if (!response.ok) {
    // Safe to read the body: on an error path there is no stream to preserve, and
    // the provider's own message is the most useful thing to show the user.
    const detail = await response.text().catch(() => "");
    return err(streamStatusError(request.providerId, response.status, detail));
  }

  if (response.body === null) {
    return err(
      appError("provider_error", `${request.providerId} returned an empty response stream.`, {
        details: { provider: request.providerId },
        retryable: true,
      }),
    );
  }

  return ok(response.body);
}

/** Truncates a provider's error body for a user-facing message. */
function summarise(body: string): string {
  const collapsed = body.replace(/\s+/g, " ").trim();
  return collapsed.length > 300 ? `${collapsed.slice(0, 300)}…` : collapsed;
}

/**
 * Maps a failed streaming request's status onto an `AppError`.
 *
 * Mirrors `http.ts`'s mapping rather than importing it, because the module keeps
 * those helpers private and the distinction that matters is the same one: 401/403
 * is the user's to fix and retrying is pointless, everything 5xx is worth another
 * attempt.
 */
export function streamStatusError(providerId: string, status: number, body: string): AppError {
  if (status === 401 || status === 403) {
    return appError(
      "credential_missing",
      `${providerId} rejected the credentials. Reconnect the provider in Connections.`,
      { details: { provider: providerId, status }, retryable: false },
    );
  }
  if (status === 429) {
    return appError("rate_limited", `${providerId} rate-limited the request.`, {
      details: { provider: providerId, status },
      retryable: true,
    });
  }
  if (status === 408 || status === 504) {
    return appError("provider_timeout", `${providerId} timed out.`, {
      details: { provider: providerId, status },
      retryable: true,
    });
  }
  return appError("provider_error", `${providerId} returned ${status}: ${summarise(body)}`, {
    details: { provider: providerId, status },
    retryable: status >= 500 && status !== 501,
  });
}

/**
 * Reports a provider payload that did not match its schema.
 *
 * Non-retryable on purpose: a provider that changed its response shape will send
 * the same unrecognised shape again, and retrying converts a clear bug report
 * into a burned queue. The Zod issue paths go in `details`, the one part of an
 * error the engine logs, so the mismatch is diagnosable from the log; the payload
 * itself does not, because a prompt echo would put conversation content into an
 * error that gets returned over the API.
 */
export function schemaError(providerId: string, path: string, cause?: unknown): AppError {
  const details = { provider: providerId, payload: path };
  const issues =
    cause instanceof z.ZodError
      ? {
          issues: cause.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; "),
        }
      : {};
  return appError(
    "provider_error",
    `${providerId} sent a ${path} message in a shape Bulbula does not recognise. This usually means the provider changed its API.`,
    { details: { ...details, ...issues }, retryable: false, cause },
  );
}
