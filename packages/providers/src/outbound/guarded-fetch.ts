import { lookup as dnsLookup } from "node:dns/promises";
import {
  request as httpRequest,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type RequestOptions,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { appError, err, ok, type AppError, type Result } from "@voxai/core";
import { isBlockedAddress } from "./blocked-addresses";

/**
 * Fetches a URL that a tenant (a workspace admin, or a model filling a tool's URL
 * template) chose, without letting that URL reach Bulbula's own network.
 *
 * A plain `fetch` checks nothing about where a URL points. A source URL of
 * `http://169.254.169.254/latest/meta-data/` reads the cloud metadata service, which
 * hands out the instance's credentials, and `http://localhost:…` reads whatever internal
 * service shares the host. Checking the hostname is not enough: a public name can resolve
 * to a private address, a public URL can redirect to a private one, and a name can
 * resolve to a public address when checked and a private one when dialled (DNS
 * rebinding).
 *
 * So this module resolves the host itself, refuses if any answer is private, and hands
 * the socket exactly the addresses it checked through `http.request`'s `lookup` option.
 * There is no second resolution for an attacker's DNS server to answer differently, and
 * TLS still verifies the certificate against the hostname. Every redirect hop goes
 * through the same check, and the size and time of the whole exchange are capped.
 *
 * Global `fetch` cannot do this: pinning its connection needs an `undici` dispatcher,
 * which would be a new dependency. `node:http` and `node:https` take `lookup` directly.
 */

/** Whether tenant-supplied URLs may reach private networks. From the service's env. */
export type OutboundPolicy = { readonly allowsPrivateNetworks: boolean };

export type ResolvedAddress = { readonly address: string; readonly family: 4 | 6 };

/** DNS resolution, injectable so tests never touch real DNS. */
export type ResolveHost = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export type GuardedRequest = {
  readonly url: string;
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Ceiling on the whole exchange, every redirect hop included. */
  readonly timeoutMs: number;
  /** The response body is refused past this many bytes. */
  readonly maxBytes: number;
  /** 0 returns a 3xx as the response. Redirects are followed only for GET. */
  readonly maxRedirects: number;
  readonly signal?: AbortSignal;
  readonly policy: OutboundPolicy;
  /** Test seams. Production omits both. */
  readonly resolveHost?: ResolveHost;
  readonly isAllowedAddress?: (address: string) => boolean;
};

export type GuardedResponse = {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Headers;
  readonly bytes: Uint8Array;
  /** The host of the URL that produced this response, for logs. Never the full URL. */
  readonly host: string;
};

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * Headers that carry a credential for the origin they were sent to. Dropped when a
 * redirect leaves that origin, as `fetch` does, because recording downloads send carrier
 * credentials through here and a carrier's redirect must not hand them to another host.
 */
const CREDENTIAL_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
]);

const resolveWithDns: ResolveHost = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, order: "verbatim" });
  return records.map((record) => ({
    address: record.address,
    family: record.family === 6 ? 6 : 4,
  }));
};

/** Everything that stays fixed across the hops of one `guardedFetch`. */
type Exchange = {
  readonly request: GuardedRequest;
  readonly method: NonNullable<GuardedRequest["method"]>;
  readonly isAllowedAddress: (address: string) => boolean;
  readonly resolveHost: ResolveHost;
  readonly timeout: AbortSignal;
  readonly signal: AbortSignal;
};

/**
 * Fetches a tenant-supplied URL, refusing private, loopback and link-local addresses on
 * every hop. Never throws: every failure is an `Err` whose message is safe to show the
 * tenant, naming the host but never the full URL or a resolved address.
 */
export function guardedFetch(request: GuardedRequest): Promise<Result<GuardedResponse>> {
  const isAllowedAddress =
    request.isAllowedAddress ??
    (request.policy.allowsPrivateNetworks
      ? () => true
      : (address: string) => !isBlockedAddress(address));

  // Created once, before the first hop, so the ceiling covers the whole exchange rather
  // than restarting on every redirect.
  const timeout = AbortSignal.timeout(request.timeoutMs);
  const signal =
    request.signal === undefined ? timeout : AbortSignal.any([timeout, request.signal]);

  // Lower-cased so the credential headers can be found and dropped on a redirect, and so
  // a caller's own `Accept-Encoding` cannot sit beside ours.
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    headers[name.toLowerCase()] = value;
  }

  return fetchHop(
    {
      request,
      method: request.method ?? "GET",
      isAllowedAddress,
      resolveHost: request.resolveHost ?? resolveWithDns,
      timeout,
      signal,
    },
    request.url,
    headers,
    0,
  );
}

/**
 * One hop of the exchange. Recursive rather than a loop because each hop awaits the one
 * before it; the depth is bounded by `maxRedirects`.
 */
async function fetchHop(
  exchange: Exchange,
  target: string,
  headers: Readonly<Record<string, string>>,
  hop: number,
): Promise<Result<GuardedResponse>> {
  const { request } = exchange;

  const url = URL.parse(target);
  if (url === null) {
    return err(
      appError("invalid_input", "Only http and https URLs can be fetched.", { retryable: false }),
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return err(
      appError("invalid_input", "Only http and https URLs can be fetched.", {
        details: { protocol: url.protocol },
        retryable: false,
      }),
    );
  }

  const host = url.host;
  const hostname = url.hostname.replace(/^\[|\]$/g, "");

  // Node does not call `lookup` for an IP literal, so the pinned lookup below never sees
  // one. Checked here instead, before anything connects.
  if (isIP(hostname) !== 0 && !exchange.isAllowedAddress(hostname)) {
    return err(refused(host, hostname));
  }

  let refusedByLookup = false;
  const options: RequestOptions = {
    method: exchange.method,
    headers: outgoingHeaders(headers, request.body),
    lookup: pinnedLookup(exchange.resolveHost, exchange.isAllowedAddress, () => {
      refusedByLookup = true;
    }),
    signal: exchange.signal,
    // A pooled socket would skip `lookup` and reuse whatever address it was opened to.
    agent: false,
  };

  let response: IncomingMessage;
  try {
    response = await send(url, options, request.body);
  } catch (cause) {
    return err(failure(exchange, host, hostname, refusedByLookup, cause));
  }

  const status = response.statusCode ?? 0;
  const location = response.headers.location;
  if (
    REDIRECT_STATUSES.has(status) &&
    location !== undefined &&
    exchange.method === "GET" &&
    request.maxRedirects > 0
  ) {
    // The redirect's own body is never read; draining it frees the socket.
    response.resume();

    if (hop >= request.maxRedirects) {
      return err(
        appError("invalid_input", `${host} redirected too many times.`, {
          details: { host, maxRedirects: request.maxRedirects },
          retryable: false,
        }),
      );
    }

    const next = URL.parse(location, url);
    if (next === null) {
      return err(
        appError("invalid_input", `${host} sent a redirect that is not a valid URL.`, {
          details: { host },
          retryable: false,
        }),
      );
    }

    const nextHeaders = { ...headers };
    if (next.origin !== url.origin) {
      for (const name of CREDENTIAL_HEADERS) delete nextHeaders[name];
    }
    return fetchHop(exchange, next.href, nextHeaders, hop + 1);
  }

  const declaredLength = Number(response.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > request.maxBytes) {
    response.destroy();
    return err(tooLarge(host, request.maxBytes));
  }

  let bytes: Uint8Array | null;
  try {
    bytes = await readBody(response, request.maxBytes);
  } catch (cause) {
    return err(failure(exchange, host, hostname, refusedByLookup, cause));
  }
  if (bytes === null) return err(tooLarge(host, request.maxBytes));

  return ok({
    status,
    ok: status >= 200 && status < 300,
    headers: responseHeaders(response),
    bytes,
    host,
  });
}

function outgoingHeaders(
  headers: Readonly<Record<string, string>>,
  body: string | undefined,
): OutgoingHttpHeaders {
  // `identity` because this client does not decompress: a gzip body would be stored as
  // gzip and its size cap would measure the wrong thing.
  const outgoing: OutgoingHttpHeaders = { ...headers, "accept-encoding": "identity" };
  if (body !== undefined) outgoing["content-length"] = Buffer.byteLength(body);
  return outgoing;
}

/**
 * A `lookup` for `http.request` that answers only with addresses `isAllowedAddress`
 * accepts. The socket connects to exactly what this returns.
 */
function pinnedLookup(
  resolveHost: ResolveHost,
  isAllowedAddress: (address: string) => boolean,
  onRefused: () => void,
): LookupFunction {
  return (hostname, options, callback) => {
    const notFound = (): NodeJS.ErrnoException =>
      Object.assign(new Error(`No address found for ${hostname}.`), { code: "ENOTFOUND" });

    resolveHost(hostname).then(
      (addresses) => {
        if (addresses.length === 0) {
          callback(notFound(), "");
          return;
        }
        // Any blocked record refuses the host, not just the first: Node's happy-eyeballs
        // may dial any address in the answer, so a public record beside a private one
        // would otherwise be a coin toss an attacker can retry until it lands.
        if (addresses.some((resolved) => !isAllowedAddress(resolved.address))) {
          onRefused();
          callback(new Error(`${hostname} resolves to a refused address.`), "");
          return;
        }

        const family =
          options.family === 4 || options.family === "IPv4"
            ? 4
            : options.family === 6 || options.family === "IPv6"
              ? 6
              : 0;
        const matching =
          family === 0 ? addresses : addresses.filter((resolved) => resolved.family === family);
        const first = matching[0];
        if (first === undefined) {
          callback(notFound(), "");
          return;
        }
        if (options.all === true) {
          callback(
            null,
            matching.map((resolved) => ({ address: resolved.address, family: resolved.family })),
          );
          return;
        }
        callback(null, first.address, first.family);
      },
      (cause: unknown) => {
        callback(new Error(`Could not resolve ${hostname}.`, { cause }), "");
      },
    );
  };
}

/** Sends one request and settles on the response headers or the first error. */
function send(
  url: URL,
  options: RequestOptions,
  body: string | undefined,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const outgoing = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      options,
      resolve,
    );
    outgoing.on("error", reject);
    if (body !== undefined) outgoing.write(body);
    outgoing.end();
  });
}

/**
 * Reads a response body, or `null` once it passes `maxBytes` (the response is destroyed
 * then, so the rest is never downloaded). Rejects if the connection fails or is aborted
 * before the body ends.
 */
function readBody(response: IncomingMessage, maxBytes: number): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;

    response.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) {
        resolve(null);
        response.destroy();
        return;
      }
      chunks.push(chunk);
    });
    // Copied out of `Buffer.concat`, whose result may be a view into Node's shared pool.
    response.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    response.on("error", reject);
    // A close without an end is a connection cut short, by the peer or by our signal.
    // After `end` or `null` the promise has settled and this does nothing.
    response.on("close", () => {
      if (!response.complete) reject(new Error("The connection closed before the body ended."));
    });
  });
}

function responseHeaders(response: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

/**
 * The refusal. Names the host so the tenant can see which URL was refused, but never the
 * address it resolved to, which would map Bulbula's internal network for them. A URL whose
 * host is itself an IP literal is not named either, for the same reason when it arrived
 * through someone else's redirect.
 */
function refused(host: string, hostname: string): AppError {
  const named = isIP(hostname) === 0;
  return appError(
    "invalid_input",
    named
      ? `Bulbula does not fetch ${host} because it resolves to a private or internal network address.`
      : "Bulbula does not fetch this URL because it points to a private or internal network address.",
    {
      details: named ? { host, reason: "private_address" } : { reason: "private_address" },
      retryable: false,
    },
  );
}

function tooLarge(host: string, maxBytes: number): AppError {
  return appError("invalid_input", `${host} sent more than ${maxBytes} bytes.`, {
    details: { host, maxBytes },
    retryable: false,
  });
}

/** Maps a failed hop to one error, asking which of the known causes it was. */
function failure(
  exchange: Exchange,
  host: string,
  hostname: string,
  refusedByLookup: boolean,
  cause: unknown,
): AppError {
  if (refusedByLookup) return refused(host, hostname);
  if (exchange.timeout.aborted) {
    return appError(
      "provider_timeout",
      `${host} did not respond within ${exchange.request.timeoutMs}ms.`,
      { details: { host }, retryable: true },
    );
  }
  if (exchange.request.signal?.aborted === true) {
    return appError("invalid_state", "The request was cancelled.", { retryable: false });
  }
  return appError("provider_error", `Could not reach ${host}.`, {
    details: { host },
    retryable: true,
    cause,
  });
}
