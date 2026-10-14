import {
  guardedFetch,
  type GuardedRequest,
  type OutboundPolicy,
  type ResolveHost,
} from "@voxai/providers";
import type { ToolFetch } from "./tools.js";

/**
 * Ceiling on one tool request, every redirect included. The `httpBindingSchema` maximum
 * in `@voxai/core`; each tool's own, usually shorter, timeout still arrives through the
 * signal `executeTool` passes in.
 */
const TOOL_FETCH_CEILING_MS = 8_000;

/**
 * Ceiling on a tool's response. The body becomes model context, read on every later turn
 * of the call, so a tool that returns a whole database dump is refused rather than fed to
 * the model.
 */
const TOOL_RESPONSE_MAX_BYTES = 256 * 1024;

/** A mutable `GuardedRequest`, so absent fields stay genuinely absent. */
type GuardedRequestDraft = {
  -readonly [Key in keyof GuardedRequest]: GuardedRequest[Key];
};

/** What `guardedToolFetch` needs: the deployment's policy, and a DNS seam for tests. */
export type GuardedToolFetchParams = {
  readonly outbound: OutboundPolicy;
  /** Injected by tests; production uses DNS. */
  readonly resolveHost?: ResolveHost;
};

/**
 * The `ToolFetch` the engine runs HTTP tools with, guarded so a tool URL (which a
 * workspace admin writes and the model's arguments can fill) cannot reach private,
 * loopback or cloud-metadata addresses unless the deployment allows it.
 */
export function guardedToolFetch(params: GuardedToolFetchParams): ToolFetch {
  return async (url, init) => {
    // `httpBindingSchema` allows only these methods, but `ToolFetchInit` carries a plain
    // string, so the narrowing happens here rather than through an assertion.
    const method = toolMethods.find((candidate) => candidate === init.method);
    if (method === undefined) throw new Error(`Tools cannot use the ${init.method} method.`);

    const request: GuardedRequestDraft = {
      url,
      method,
      headers: init.headers,
      signal: init.signal,
      timeoutMs: TOOL_FETCH_CEILING_MS,
      maxBytes: TOOL_RESPONSE_MAX_BYTES,
      maxRedirects: 3,
      policy: params.outbound,
    };
    if (init.body !== undefined) request.body = init.body;
    if (params.resolveHost !== undefined) request.resolveHost = params.resolveHost;

    const response = await guardedFetch(request);
    if (!response.ok) {
      // Thrown because the `ToolFetch` seam is fetch-shaped: a failed request rejects.
      // `executeTool`'s `catch` is the handler, which turns it into a result the model
      // reads, so this is a rethrow with context rather than a swallowed failure. The
      // message names only the host, never a resolved address.
      throw new Error(response.error.message, { cause: response.error });
    }

    const { ok, status, bytes } = response.value;
    return { ok, status, text: async () => new TextDecoder().decode(bytes) };
  };
}

const toolMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
