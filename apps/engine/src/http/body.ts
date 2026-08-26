import type { IncomingMessage } from "node:http";
import { appError, err, ok, type Result } from "@voxai/core";

/**
 * Reading a request body, and the headers a webhook signature needs.
 *
 * ## Why the raw text, and only the raw text
 *
 * `TelephonyAdapter.parseWebhook` takes `rawBody` as a string and says why: "signature
 * verification hashes the exact bytes the provider sent, and JSON round-tripping changes
 * them." So this never parses. A body that has been through `JSON.parse` and back has had
 * its key order and whitespace normalised, and the signature over it no longer verifies —
 * which fails closed, so every webhook from the provider is rejected and the symptom is a
 * phone that rings and nobody answers.
 *
 * ## Why there is a size limit
 *
 * These endpoints are public, because a carrier has to reach them. Without a cap, a single
 * request can make the process allocate until it dies, taking every call on the instance
 * with it. Webhook bodies are a few hundred bytes; the cap is generous by three orders of
 * magnitude and still bounded.
 */

/**
 * Ceiling on a request body.
 *
 * 64KB. A Twilio status callback is under 1KB and the largest thing we accept — an outbound
 * call request with prompt variables — is a few KB. Anything approaching this is either a
 * bug or an attack.
 */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Reads the whole body as UTF-8 text.
 *
 * Returns a `Result` rather than throwing, because every caller is a request handler that
 * has to answer with a status code either way. A client that disconnects mid-body is
 * ordinary rather than exceptional.
 */
export async function readBody(request: IncomingMessage): Promise<Result<string>> {
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    for await (const chunk of request) {
      // SAFETY: an `IncomingMessage` with no encoding set yields `Buffer` chunks, which is
      // the default and never changed here. `Buffer.from` on an already-Buffer is a no-op
      // view rather than a copy, so this is also the cheap way to satisfy the type.
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      total += buffer.byteLength;

      if (total > MAX_BODY_BYTES) {
        return err(
          appError("invalid_input", "This request body is too large.", {
            details: { limitBytes: MAX_BODY_BYTES },
            retryable: false,
          }),
        );
      }
      chunks.push(buffer);
    }
  } catch (cause) {
    return err(
      appError("invalid_input", "This request body could not be read.", {
        retryable: false,
        cause,
      }),
    );
  }

  return ok(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Flattens Node's headers into the shape `parseWebhook` takes.
 *
 * Node lowercases incoming names and may hand back an array for a repeated header. A
 * repeated header is joined with `, ` per RFC 9110 rather than having one value picked,
 * because picking silently discards data — and `readHeader` in `@voxai/providers` is
 * case-insensitive, so it will find the signature either way.
 */
export function flattenHeaders(request: IncomingMessage): Readonly<Record<string, string>> {
  const headers = new Map<string, string>();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return Object.fromEntries(headers);
}

/**
 * The exact public URL the provider posted to.
 *
 * Twilio signs this string, so getting it wrong is the single most common cause of a webhook
 * that verifies in development and fails in production — `twilioSignature` says so
 * explicitly. Two details matter:
 *
 * - **The scheme comes from `PUBLIC_ENGINE_URL`, not from the socket.** Behind Render's
 *   proxy the connection to us is plain HTTP while the provider used HTTPS, and a scheme
 *   read from the socket produces a signature over `http://…` that cannot match.
 * - **The query string is included**, because the provider signed the whole URL.
 *
 * Deriving the host from configuration rather than the `Host` header is also what stops a
 * forged `Host` from being used to make a signature verify against an attacker's URL.
 */
export function publicUrlFor(publicOrigin: string, request: IncomingMessage): string {
  return `${publicOrigin}${request.url ?? "/"}`;
}
