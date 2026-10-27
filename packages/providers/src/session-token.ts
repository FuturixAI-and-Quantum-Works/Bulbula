import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetchJson, type ProviderRequest } from "./http";

/**
 * Exchanges a long-lived API key for a short-lived streaming token.
 *
 * ## Why the streaming adapters do this instead of sending the key
 *
 * Neither Node's global `WebSocket` nor a browser's can set a handshake header, and
 * AssemblyAI and ElevenLabs only accept the API key as a header on their streaming
 * endpoints. Both offer the same escape hatch: a plain HTTPS request, where a header
 * *can* be set, returns a single-use token that the socket then carries in its query
 * string. A URL is the one place a credential is most likely to be logged, so what
 * travels there is a token that expires in minutes and is spent on first use, never
 * the key itself.
 *
 * The exchange also surfaces a bad key as a 401 with a readable message, which a
 * refused WebSocket handshake cannot: the browser API hides the status code.
 */

const tokenResponseSchema = z.object({ token: z.string().min(1) });

export async function fetchStreamingToken(params: {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly providerId: string;
  readonly signal: AbortSignal;
}): Promise<Result<string>> {
  const request: ProviderRequest = {
    url: params.url,
    method: params.method,
    headers: params.headers,
    providerId: params.providerId,
    signal: params.signal,
  };

  const response = await providerFetchJson<unknown>(request);
  if (!response.ok) return response;

  const parsed = tokenResponseSchema.safeParse(response.value);
  if (!parsed.success) {
    return err(
      appError(
        "provider_error",
        `${params.providerId} returned a streaming token Bulbula does not recognise. This usually means the provider changed its API.`,
        { details: { provider: params.providerId }, retryable: false, cause: parsed.error },
      ),
    );
  }
  return ok(parsed.data.token);
}
