import type { RawData } from "ws";

/**
 * Bridging a `ws` socket onto the DOM `WebSocket` interface the adapters expect.
 *
 * ## Why a bridge is needed at all
 *
 * `TelephonyAdapter.attachMediaSocket` takes a DOM `WebSocket`, and `socketMessages` in
 * `@voxai/providers` drives it with `addEventListener`, `event.data`, `readyState`, and
 * the `WebSocket.OPEN` constant. Node has a global `WebSocket` that satisfies all of
 * that — but only as a *client*. There is no server implementation in Node's global, so
 * accepting an inbound connection means `ws`, whose socket is an `EventEmitter`:
 * `on("message", data => ...)` rather than `addEventListener("message", event => ...)`.
 *
 * The two are close enough that the mismatch is easy to miss and fails in the worst
 * possible way. `ws` does support `addEventListener`, and it does deliver an object with
 * a `.data` property — so a naive hand-off appears to work, right up to the point where
 * `event.data` is a Node `Buffer` rather than a `string`. Then:
 *
 * - `socketMessages` checks `typeof data === "string" || data instanceof ArrayBuffer`.
 *   A `Buffer` is neither, so **every frame is silently dropped**. The socket connects,
 *   the carrier streams audio, and the engine sees nothing at all. No error anywhere.
 * - Even if it passed the check, `Buffer` is a `Uint8Array` view over a *pooled*
 *   ArrayBuffer with a non-zero `byteOffset`. `wire.ts` documents exactly this trap:
 *   reading it as `new Int16Array(chunk.data.buffer)` ignores the offset and yields
 *   audio that flows and is noise.
 *
 * So this bridge exists to do one thing correctly: hand the adapter a `string` for a text
 * frame, and an exactly-sized standalone `ArrayBuffer` for a binary one.
 *
 * ## Why the frames are decoded here rather than in the adapter
 *
 * Because the adapters are shared with the browser-call path, where frames really do
 * arrive as strings and `ArrayBuffer`s. Teaching each adapter about `Buffer` would push a
 * Node-only concern into code that also runs in a browser, and there are four telephony
 * adapters to get it wrong in.
 */

/**
 * The DOM `WebSocket` surface `socketMessages` and the adapters actually use.
 *
 * Declared structurally rather than asserting to `WebSocket`, so the compiler checks that
 * every member the adapters touch is really provided. A cast to the full DOM type would
 * compile and then fail at runtime on the first member that is missing — which is how the
 * `Buffer` bug above would have shipped.
 */
export type AdapterSocket = {
  readonly readyState: number;
  addEventListener: (type: string, listener: AdapterListener) => void;
  removeEventListener: (type: string, listener: AdapterListener) => void;
  /** Text for JSON protocols; bytes for Vonage, whose audio frames are binary. */
  send: (data: string | Uint8Array) => void;
  close: (code?: number, reason?: string) => void;
};

/**
 * A DOM-style listener, as the adapters write them.
 *
 * `data` is optional and `unknown` because that is exactly what the DOM gives them: a
 * `MessageEvent.data` is `any`, and `socketMessages` is the boundary that narrows it. A
 * `close` or `error` event carries no data at all.
 */
export type AdapterListener = (event: { data?: unknown }) => void;

/**
 * A listener as `ws` will call it.
 *
 * Two optional parameters rather than a variadic: the message wrapper uses both arguments,
 * the close and error wrappers use neither, and this only has to be precise enough for
 * `on` and `off` to agree on identity.
 */
type WsListener = (data?: RawData, isBinary?: boolean) => void;

/**
 * The `ws` socket surface this bridge drives.
 *
 * Declared structurally rather than importing `ws`'s `WebSocket` class, so the only
 * members named are the five actually used. That is what makes the bridge testable without
 * a real socket: a fake `EventEmitter` satisfies this outright, where the class type would
 * force a cast and a cast would hide a missing member until it was called on a live call.
 */
export type WsSocket = {
  readonly readyState: number;
  on: (type: string, listener: WsListener) => void;
  off: (type: string, listener: WsListener) => void;
  /** `ws` sends a string as a text frame and bytes as a binary frame. */
  send: (data: string | Uint8Array) => void;
  close: (code?: number, reason?: string) => void;
};

/**
 * `WebSocket.OPEN`. Spelled out because the adapters compare `readyState` against the
 * global `WebSocket.OPEN` constant, and `ws` uses the same numbering — this is here so the
 * bridge's own checks cannot drift from theirs.
 */
const OPEN = 1;

/**
 * Wraps a `ws` socket so an adapter can drive it as a DOM `WebSocket`.
 *
 * Listeners are wrapped rather than forwarded, because the payload conversion has to
 * happen per frame and `removeEventListener` must still work afterwards — the adapters
 * rely on it: Twilio's `attachMediaSocket` removes its `start`-frame listener once it has
 * the stream id. So each wrapper is remembered against the original listener and looked
 * up on removal. Without that map, removal silently does nothing and the adapter parses
 * every frame twice for the rest of the call.
 */
/**
 * Bridges a `ws` socket and presents it as the DOM `WebSocket` the adapters demand.
 *
 * ## Why this cast exists, in one place
 *
 * `TelephonyAdapter.attachMediaSocket` declares `socket: WebSocket` — the full DOM interface,
 * with `binaryType`, `bufferedAmount`, `extensions`, `onclose`, `dispatchEvent`, and ten more
 * members. The adapters use five of them. There is no way to satisfy the declared type from a
 * Node *server* socket, because Node's global `WebSocket` is client-only and `ws`'s server
 * socket is an `EventEmitter`.
 *
 * So the cast is unavoidable given the contract, and the useful thing is to confine it here
 * rather than repeat it at each call site. `AdapterSocket` above is the honest type: it lists
 * exactly what the adapters touch, and the compiler checks the bridge provides all of it.
 * If an adapter ever reaches for a sixth member, this cast is what turns that into a runtime
 * failure — which is why the member list is documented rather than left implicit.
 *
 * The right fix is narrowing `attachMediaSocket`'s parameter to the surface it actually uses;
 * that is a change to `@voxai/providers` and is flagged rather than made here.
 */
export function bridgeMediaSocket(socket: WsSocket): WebSocket {
  // Widened through a declared `unknown` binding rather than a `as unknown as` chain, which
  // `no-chained-type-assertions` rightly bans: a chain hides how far the type travelled. This
  // says it in two steps that are each visible.
  const bridged: unknown = bridgeSocket(socket);

  // SAFETY: the adapters and `socketMessages` use only `readyState`, `addEventListener`,
  // `removeEventListener`, `send`, and `close` — the five members `AdapterSocket` declares and
  // `bridgeSocket` implements, checked by the compiler at that call above. The declared
  // `WebSocket` type is far wider than what is exercised, and no Node server socket can
  // satisfy it; see the note on this function.
  return bridged as WebSocket;
}

export function bridgeSocket(socket: WsSocket): AdapterSocket {
  /**
   * Original listener to the wrapper actually registered on `ws`.
   *
   * Keyed per event type, since the same function can legitimately be registered for both
   * `close` and `error` — `socketMessages` does exactly that with its `finish` handler,
   * and one shared key would unregister both when the adapter removed either.
   *
   * Typed loosely on the wrapper side because `ws` passes different arguments per event:
   * `(data, isBinary)` for a message, nothing for a close. Only `off` consumes these, and
   * it only needs identity.
   */
  const wrappers = new Map<string, Map<AdapterListener, WsListener>>();

  const wrappersFor = (type: string) => {
    const existing = wrappers.get(type);
    if (existing !== undefined) return existing;
    const created = new Map<AdapterListener, WsListener>();
    wrappers.set(type, created);
    return created;
  };

  return {
    // A getter, not a snapshot. The adapters check `readyState` immediately before every
    // send; a value captured at bridge time would report OPEN for the rest of a call that
    // had already closed, and every send would throw.
    get readyState() {
      return socket.readyState;
    },

    addEventListener(type, listener) {
      if (type === "message") {
        // `ws` in its EventEmitter mode passes `(data, isBinary)` rather than an event
        // object, and `isBinary` is the only way to tell a text frame from a binary one
        // that happens to hold valid UTF-8. `event.data` alone cannot distinguish them.
        const wrapper: WsListener = (data, isBinary) => {
          // `data` is optional only to satisfy the shared listener type; `ws` always
          // passes it on a message event. An empty buffer is the inert reading if it ever
          // did not, and `socketMessages` will pass it through as a zero-length frame
          // rather than treating it as end of stream.
          listener({ data: toFrame(data ?? Buffer.alloc(0), isBinary === true) });
        };
        wrappersFor(type).set(listener, wrapper);
        socket.on("message", wrapper);
        return;
      }

      const wrapper = () => {
        listener({});
      };
      wrappersFor(type).set(listener, wrapper);
      socket.on(type, wrapper);
    },

    removeEventListener(type, listener) {
      const registered = wrappersFor(type);
      const wrapper = registered.get(listener);
      if (wrapper === undefined) return;
      registered.delete(listener);
      socket.off(type, wrapper);
    },

    send(data) {
      // Dropped rather than thrown when the socket is gone. The adapters call `send`
      // without a catch — `writeAudio` returns `Promise<void>` with no error channel — and
      // a call that ended while audio was in flight is ordinary rather than a failure.
      if (socket.readyState !== OPEN) return;
      socket.send(data);
    },

    close(code, reason) {
      if (socket.readyState !== OPEN) return;
      socket.close(code, reason);
    },
  };
}

/**
 * Converts one `ws` payload into what `socketMessages` will accept.
 *
 * The two branches are the whole point of this module. A text frame becomes a `string`; a
 * binary frame becomes a standalone `ArrayBuffer`. Anything else would be silently
 * discarded by `socketMessages`'s type check, which is a call with no audio and no error.
 */
function toFrame(data: RawData, isBinary: boolean): string | ArrayBuffer {
  const buffer = bufferLike(data);

  if (!isBinary) {
    // A text frame. `ws` hands it over as a `Buffer` regardless, so it is decoded here
    // rather than left for the adapter to guess at.
    return buffer.toString("utf8");
  }

  // Copied into an exactly-sized buffer. `Buffer` is a view over Node's shared pool with
  // a non-zero `byteOffset`, and handing `.buffer` straight to a `DataView` or an
  // `Int16Array` — which the transcode path in `audio.ts` does — reads the wrong bytes
  // and produces audio that flows and is noise. `wire.ts` documents the same trap on the
  // decode side.
  const copy = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(copy).set(buffer);
  return copy;
}

/**
 * Normalises a `ws` payload to a single `Buffer`.
 *
 * `RawData` is `Buffer | ArrayBuffer | Buffer[]`. All three are handled rather than
 * assumed away: the array arrives when a fragmented message is not reassembled, which is
 * exactly what a large audio chunk becomes under load — the case least likely to show up
 * in testing and most likely to be a call that has gone quiet.
 */
function bufferLike(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}
