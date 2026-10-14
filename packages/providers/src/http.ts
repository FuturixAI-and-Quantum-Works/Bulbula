import { appError, err, ok, type AppError, type ErrorCode, type Result } from "@voxai/core";

/**
 * The HTTP and WebSocket plumbing every adapter shares.
 *
 * Extracted because the same three mistakes appear in every hand-written provider
 * client, and each one only shows up under load: a request with no timeout that
 * hangs a call forever, an error path that puts the provider's response body
 * (including its echo of our API key) into a log, and a status code mapped to a
 * generic 500 so the user is told "an error occurred" when the real problem is an
 * expired key they could fix themselves.
 */

/**
 * Default ceiling on a single provider request.
 *
 * Deliberately short. These are one-shot control-plane calls — placing a call,
 * listing voices — and a provider that has not answered in ten seconds is not
 * about to. The streaming paths do not use this; they run for the length of a
 * call and are bounded by the call's own timeout.
 */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Maps a provider's HTTP status onto our error codes.
 *
 * The distinction that matters is 401/403 versus everything else: a bad credential
 * is the user's to fix and retrying is pointless, whereas a 502 is worth another
 * attempt. Collapsing them into one "provider error" is what produces support
 * tickets about calls that fail silently, since the user is never told their key
 * expired.
 */
function codeForStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return "credential_missing";
  if (status === 408 || status === 504) return "provider_timeout";
  if (status === 429) return "rate_limited";
  return "provider_error";
}

/** Whether a failed request could succeed if repeated unchanged. */
function retryableForStatus(status: number): boolean {
  if (status === 429) return true;
  // 5xx except 501, which means the provider will never implement it.
  return status >= 500 && status !== 501;
}

/**
 * Truncates a provider's response body for an error message.
 *
 * Bodies are included because a provider's own message ("voice_id not found") is
 * usually the most useful thing we can tell the user, and excluded past a limit
 * because some providers return an entire HTML error page. The cap is on the
 * message, not on what is logged: nothing here is logged at all.
 */
function summarise(body: string): string {
  const collapsed = body.replace(/\s+/g, " ").trim();
  return collapsed.length > 300 ? `${collapsed.slice(0, 300)}…` : collapsed;
}

export type ProviderRequest = {
  readonly url: string;
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * Serialised by the caller, so form-encoded and JSON bodies both work. A `FormData`
   * is sent as multipart, and the caller sets no content-type for it: `fetch` writes
   * the header with the boundary, and a hand-written one would lack it.
   */
  readonly body?: string | FormData;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Provider id, for the error's `details`. Never a credential. */
  readonly providerId: string;
};

/**
 * Performs a provider request and returns the response text, or a structured error.
 *
 * Always returns a `Result`. An adapter that lets a fetch rejection escape unwinds
 * the engine's pipeline mid-call, and the engine then cannot distinguish a provider
 * hiccup from a bug in our own code.
 */
export async function providerFetch(request: ProviderRequest): Promise<Result<string>> {
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Two signals to honour: our timeout, and the caller's (the call ended). Neither
  // alone is enough — without the timeout a hung provider holds the turn open, and
  // without the caller's a cancelled call keeps billing.
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal =
    request.signal === undefined ? timeout : AbortSignal.any([timeout, request.signal]);

  let response: Response;
  try {
    const init: RequestInit = {
      method: request.method ?? "GET",
      signal,
    };
    if (request.headers !== undefined) init.headers = { ...request.headers };
    if (request.body !== undefined) init.body = request.body;

    response = await fetch(request.url, init);
  } catch (cause) {
    // A network failure or an abort. `TimeoutError` and the caller's abort arrive
    // the same way, so they are separated by asking which signal fired.
    const timedOut = timeout.aborted;
    return err(
      appError(
        timedOut ? "provider_timeout" : "provider_error",
        timedOut
          ? `${request.providerId} did not respond within ${timeoutMs}ms.`
          : `Could not reach ${request.providerId}. Check the service's status page.`,
        {
          details: { provider: request.providerId },
          retryable: true,
          // The cause carries the URL but never a header, so no credential rides
          // along with it.
          cause,
        },
      ),
    );
  }

  const text = await response.text();

  if (!response.ok) {
    return err(
      appError(
        codeForStatus(response.status),
        response.status === 401 || response.status === 403
          ? `${request.providerId} rejected the credentials. Reconnect the provider in Connections.`
          : `${request.providerId} returned ${response.status}: ${summarise(text)}`,
        {
          details: { provider: request.providerId, status: response.status },
          retryable: retryableForStatus(response.status),
        },
      ),
    );
  }

  return ok(text);
}

/**
 * Performs a request and parses the response as JSON.
 *
 * Returns `provider_error` rather than throwing when a provider that promised JSON
 * sends something else, which happens on their own error pages and behind captive
 * portals.
 */
export async function providerFetchJson<T>(request: ProviderRequest): Promise<Result<T>> {
  const response = await providerFetch(request);
  if (!response.ok) return response;

  try {
    // SAFETY: unchecked by design. Every caller immediately validates with a Zod
    // schema, and duplicating that validation here would mean two schemas per
    // provider drifting apart. The cast buys the caller a typed handle, not trust.
    return ok(JSON.parse(response.value) as T);
  } catch (cause) {
    return err(
      appError(
        "provider_error",
        `${request.providerId} returned a response that is not valid JSON.`,
        { details: { provider: request.providerId }, retryable: false, cause },
      ),
    );
  }
}

/** Reports a missing credential as the user-actionable error it is. */
export function missingCredential(providerId: string, field: string): AppError {
  return appError(
    "credential_missing",
    `${providerId} needs its ${field} before it can be used. Add it in Connections.`,
    {
      // The field's *name*, never its value.
      details: { provider: providerId, field },
      retryable: false,
    },
  );
}

/**
 * Reads a required credential.
 *
 * A helper rather than an inline check at each call site so the error message is
 * identical everywhere, and so no adapter is tempted to interpolate the value into
 * a message while debugging.
 */
export function requireCredential(
  credentials: Readonly<Record<string, string>>,
  providerId: string,
  field: string,
): Result<string> {
  const value = credentials[field];
  if (value === undefined || value === "") {
    return err(missingCredential(providerId, field));
  }
  return ok(value);
}

/**
 * One frame, as a socket hands it over.
 *
 * `data` is `unknown` because that is the truth: the shape depends on `binaryType`
 * and on whether the runtime is Node or a browser. The DOM types it as `any`, which
 * is the same fact with the type system's guard down.
 */
export type SocketFrame = { readonly data: unknown };

/**
 * The part of a socket this module uses, and nothing more.
 *
 * Declared as its own type rather than taking a DOM `WebSocket`, because demanding
 * the full interface while using five members of it made every caller cast. Node has
 * no server-side `WebSocket` — its global is client-only and `ws` is an EventEmitter —
 * so the engine's media bridge had to assert its way past this, and an assertion is
 * exactly where a type stops checking anything.
 *
 * That mattered: the cast is what let a `Buffer` reach the queue as a shape the guard
 * below did not admit, and every frame was dropped in silence. Narrowing the
 * parameter to what is actually used removes the cast and the class of bug with it.
 */
export type MessageSocket = {
  readonly readyState: number;
  close: () => void;
  addEventListener: (type: string, listener: (event: SocketFrame) => void) => void;
};

/**
 * `readyState` values, from the WHATWG spec.
 *
 * Named here rather than read off the `WebSocket` global, which does not exist for a
 * server-side socket: `ws` is an EventEmitter, and Node's own global is client-only.
 * The numbers are fixed by the specification and every implementation follows them.
 */
const SOCKET_CONNECTING = 0;
const SOCKET_OPEN = 1;

/**
 * Turns a provider's socket into an async iterable of frames.
 *
 * ## Why this exists rather than an `onmessage` handler per adapter
 *
 * A socket pushes; an async iterable pulls. Bridging the two needs a queue, and the
 * queue is where the subtle bugs live. Four of them, all handled once here so that
 * nine adapters do not each get them wrong:
 *
 * 1. **Messages arriving before the consumer starts iterating.** A provider can
 *    send its "session ready" frame before the engine's `for await` loop runs, so
 *    frames are buffered from the moment the socket opens rather than from first
 *    iteration. Without this, the first frame of every call is lost.
 * 2. **Close arriving while the consumer is awaiting.** The pending promise has to
 *    resolve, not hang, or the call's task never finishes and the worker leaks it.
 * 3. **Abort mid-stream.** The signal has to close the socket *and* wake the
 *    consumer, in that order, so nothing is billed after the call ends.
 * 4. **The frame's runtime shape.** Node delivers a `Buffer`, browsers an
 *    `ArrayBuffer` or a string, and a `Buffer` is a pooled view rather than a
 *    standalone buffer. See the message handler.
 */
export function socketMessages(
  socket: MessageSocket,
  signal: AbortSignal,
): AsyncIterable<string | ArrayBuffer> {
  const queue: (string | ArrayBuffer)[] = [];
  let done = false;
  /** Resolves the consumer's pending `next()`, when it is waiting on an empty queue. */
  let wake: (() => void) | null = null;

  const notify = () => {
    const resolve = wake;
    wake = null;
    resolve?.();
  };

  const finish = () => {
    done = true;
    notify();
  };

  socket.addEventListener("message", (event: SocketFrame) => {
    // `no-runtime-typeof` is disabled for this file in `.oxlintrc.json`, and this
    // is the reason. The rule is right in general: a `typeof` check narrows a
    // representation without establishing a contract, and the fix is to parse at
    // the I/O boundary. This *is* the I/O boundary. The DOM types `event.data` as
    // `any` because a socket can deliver a string, an ArrayBuffer, a typed-array
    // view, or a Blob depending on `binaryType` and on whether the runtime is Node
    // or a browser, and nothing but a runtime check can tell them apart. Parsing
    // happens one layer up, per provider, once the frame is known to be text or
    // bytes.
    const data: unknown = event.data;

    if (typeof data === "string") {
      queue.push(data);
      notify();
      return;
    }

    if (data instanceof ArrayBuffer) {
      queue.push(data);
      notify();
      return;
    }

    /*
      A typed-array view, which is what Node actually delivers. This branch was
      missing, and its absence was a silent total failure: `ws` hands a binary frame
      over as a `Buffer`, a `Buffer` is a `Uint8Array` and therefore neither a string
      nor an `ArrayBuffer`, so every frame fell through the checks above and was
      dropped. The socket connected, the call ran, and no audio ever arrived — with
      nothing logged, because dropping was the documented behaviour for a shape we
      did not recognise. Found while wiring the engine's media bridge.

      `slice` rather than handing over `data.buffer`, and that is the second half of
      the bug. Node allocates small Buffers as views into a shared pool, so
      `buffer` is the whole pool with this frame at some `byteOffset` — passing it
      on yields several kilobytes of unrelated audio instead of the frame. Slicing
      by the view's own offset and length copies out exactly this frame.
    */
    if (ArrayBuffer.isView(data)) {
      // SAFETY: `ArrayBuffer.isView` has already established this is a typed-array
      // view; the assertion only names the shape TypeScript does not narrow to.
      const view = data as ArrayBufferView;
      // Copied through a fresh `Uint8Array` rather than `view.buffer.slice(...)`,
      // because a view's backing store may be a `SharedArrayBuffer`, whose `slice`
      // returns another `SharedArrayBuffer` and not the `ArrayBuffer` consumers
      // expect. Constructing over the view and taking `.buffer` of the copy gives a
      // plain `ArrayBuffer` in every case, and the copy is what escapes the pool.
      queue.push(new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice().buffer);
      notify();
      return;
    }

    // A Blob is dropped rather than guessed at: reading one is async, and awaiting
    // here would reorder frames against the queue. Every adapter requests
    // `arraybuffer`, so a Blob means a misconfigured socket.
  });
  socket.addEventListener("close", finish);
  socket.addEventListener("error", finish);

  signal.addEventListener(
    "abort",
    () => {
      // Close first, so no further frames are billed, then wake the consumer.
      //
      // The numeric constants rather than `WebSocket.OPEN`. Now that the parameter is
      // a structural type, the socket may be a `ws` instance on the server, where the
      // DOM `WebSocket` global does not exist — reading a static off it would throw a
      // ReferenceError inside an abort handler, which is the worst place for one. The
      // values are fixed by the WHATWG spec, so they are safe to name directly.
      if (socket.readyState === SOCKET_CONNECTING || socket.readyState === SOCKET_OPEN) {
        socket.close();
      }
      finish();
    },
    { once: true },
  );

  return {
    // `no-await-in-loop` is disabled for this file, and this loop is why. The rule
    // exists to catch sequential awaits that should have been `Promise.all`, but
    // here the sequence *is* the semantics: each iteration waits for the next frame
    // to arrive. Collecting these into a parallel batch would mean buffering the
    // whole call before yielding anything, which is the opposite of streaming.
    async *[Symbol.asyncIterator]() {
      while (true) {
        const buffered = queue.shift();
        if (buffered !== undefined) {
          yield buffered;
          continue;
        }
        if (done) return;
        // Empty and not finished: wait to be woken by a message or a close.
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

type HeaderSocketConstructor = new (
  url: string,
  init: { readonly headers: Readonly<Record<string, string>> },
) => WebSocket;

/**
 * Opens a WebSocket that sends `headers` on its handshake, for a provider that
 * authenticates there rather than through a subprotocol or the query string.
 *
 * Browsers cannot do this, so the standard constructor type has no such argument.
 * Node's global `WebSocket` is undici's, which accepts `{ headers }` as its second
 * argument and sends them.
 */
export function openSocketWithHeaders(
  url: string,
  headers: Readonly<Record<string, string>>,
): WebSocket {
  // SAFETY: on Node the global is undici's `WebSocket`, whose constructor takes
  // `string | string[] | WebSocketInit`, and `WebSocketInit.headers` is a header
  // record. This names that signature; the DOM lib only declares the browser's.
  const NodeWebSocket = WebSocket as typeof WebSocket & HeaderSocketConstructor;
  return new NodeWebSocket(url, { headers });
}

/**
 * A socket whose handshake can be awaited. `MessageSocket` plus listener removal,
 * which `socketOpen` needs so its one-shot handlers do not outlive the handshake.
 */
export type HandshakeSocket = MessageSocket & {
  removeEventListener: (type: string, listener: (event: SocketFrame) => void) => void;
};

/**
 * Waits for a socket to finish connecting.
 *
 * Providers differ on whether they expect the first frame immediately after
 * construction, and writing to a `CONNECTING` socket throws. Returning a `Result`
 * rather than throwing keeps a failed handshake — the common symptom of a bad key
 * on a streaming provider — on the same error path as everything else.
 */
export function socketOpen(
  socket: HandshakeSocket,
  providerId: string,
  timeoutMs = 5_000,
): Promise<Result<void>> {
  return new Promise((resolve) => {
    if (socket.readyState === SOCKET_OPEN) {
      resolve(ok(undefined));
      return;
    }

    const timer = setTimeout(() => {
      cleanup();
      socket.close();
      resolve(
        err(
          appError(
            "provider_timeout",
            `${providerId} did not accept the streaming connection within ${timeoutMs}ms.`,
            { details: { provider: providerId }, retryable: true },
          ),
        ),
      );
    }, timeoutMs);

    const onOpen = () => {
      cleanup();
      resolve(ok(undefined));
    };

    const onFail = () => {
      cleanup();
      resolve(
        err(
          appError(
            "provider_error",
            // A streaming provider that rejects the handshake almost always means
            // the key was refused: the HTTP status is not visible through the
            // WebSocket API, so the message has to cover both causes.
            `${providerId} refused the streaming connection. Check the credentials and the model name.`,
            { details: { provider: providerId }, retryable: true },
          ),
        ),
      );
    };

    function cleanup() {
      clearTimeout(timer);
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("error", onFail);
      socket.removeEventListener("close", onFail);
    }

    socket.addEventListener("open", onOpen);
    socket.addEventListener("error", onFail);
    socket.addEventListener("close", onFail);
  });
}
