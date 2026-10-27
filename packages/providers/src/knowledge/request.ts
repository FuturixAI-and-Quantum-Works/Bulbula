import { appError, err, ok, type AppError, type Result } from "@voxai/core";
import type { z } from "zod";
import { providerFetch, type ProviderRequest } from "../http";

/**
 * The one request path the knowledge adapters share: `providerFetch` for the timeout,
 * the status mapping and the log hygiene, then a Zod parse of the body.
 *
 * A body that does not match the schema is a `provider_error` rather than a throw, and
 * not retryable: the same request would get the same shape back.
 */

/**
 * Long enough for a provider to accept a whole document. Nothing is waiting on the other
 * end of a phone while the worker ingests, and a timeout here costs a full retry.
 */
export const KNOWLEDGE_TIMEOUT_MS = 60_000;

/** A mutable `ProviderRequest`, so `signal` and `body` can be left genuinely absent. */
type ProviderRequestDraft = { -readonly [Key in keyof ProviderRequest]: ProviderRequest[Key] };

export async function knowledgeRequest<Schema extends z.ZodType>(
  params: {
    readonly url: string;
    readonly method: NonNullable<ProviderRequest["method"]>;
    readonly headers: Readonly<Record<string, string>>;
    readonly providerId: string;
    readonly body?: string | FormData;
    readonly signal?: AbortSignal | undefined;
  },
  schema: Schema,
): Promise<Result<z.infer<Schema>>> {
  const request: ProviderRequestDraft = {
    url: params.url,
    method: params.method,
    headers: params.headers,
    providerId: params.providerId,
    timeoutMs: KNOWLEDGE_TIMEOUT_MS,
  };
  if (params.body !== undefined) request.body = params.body;
  if (params.signal !== undefined) request.signal = params.signal;

  const response = await providerFetch(request);
  if (!response.ok) return response;

  // An empty body, which some deletes send, is parsed as `null` so the schema decides.
  const text = response.value.trim();
  let parsed: z.ZodSafeParseResult<z.infer<Schema>>;
  try {
    parsed = schema.safeParse(text === "" ? null : JSON.parse(text));
  } catch (cause) {
    return err(unexpectedResponse(params.providerId, cause));
  }
  if (!parsed.success) return err(unexpectedResponse(params.providerId, parsed.error));
  return ok(parsed.data);
}

function unexpectedResponse(providerId: string, cause: unknown): AppError {
  return appError("provider_error", `${providerId} returned a response Bulbula could not read.`, {
    details: { provider: providerId },
    retryable: false,
    cause,
  });
}

/** Whether a failed request was answered with this HTTP status. */
export function failedWithStatus(error: AppError, status: number): boolean {
  return error.details?.["status"] === status;
}
