import { z } from "zod";
import type { SocketFrame } from "../http";

/** A JSON text frame an adapter sent: always an object, keyed by string. */
const jsonFrameSchema = z.record(z.string(), z.json());
export type JsonFrame = z.infer<typeof jsonFrameSchema>;

/**
 * A stand-in for the global `WebSocket`, for driving an adapter's whole session in a
 * test: what it connects to, what it sends, and what it makes of recorded provider
 * frames.
 *
 * Installed on `globalThis` rather than injected, because the adapters construct
 * their socket with the global exactly as they do on a real call, and a test that
 * swapped in a different construction path would not be testing that.
 *
 * It opens on the next macrotask, so `socketOpen` sees the ordinary connecting-then-
 * open sequence.
 */
export class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  /** Every socket constructed since the last `install`, oldest first. */
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readonly protocols: readonly string[];
  /** Handshake headers, from undici's `{ headers }` form that `openSocketWithHeaders` uses. */
  readonly headers: Readonly<Record<string, string>>;
  readyState = FakeWebSocket.CONNECTING;
  binaryType = "blob";
  /** What the adapter sent: text frames as strings, binary frames as bytes. */
  readonly sent: (string | Uint8Array)[] = [];

  private readonly listeners = new Map<string, Set<(event: SocketFrame) => void>>();

  constructor(
    url: string,
    protocols?:
      | string
      | readonly string[]
      | { readonly headers: Readonly<Record<string, string>> },
  ) {
    this.url = url;
    if (protocols instanceof Object && "headers" in protocols) {
      this.protocols = [];
      this.headers = protocols.headers;
    } else {
      this.protocols = protocols === undefined ? [] : [protocols].flat();
      this.headers = {};
    }
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.dispatch("open", { data: undefined });
    }, 0);
  }

  addEventListener(type: string, listener: (event: SocketFrame) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: SocketFrame) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | Uint8Array): void {
    if (this.readyState !== FakeWebSocket.OPEN)
      throw new Error("send on a socket that is not open");
    this.sent.push(data);
  }

  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatch("close", { data: undefined });
  }

  /** The provider closing the socket, with the close code and reason a `CloseEvent` carries. */
  serverClose(code: number, reason = ""): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    const event = { data: undefined, code, reason };
    this.dispatch("close", event);
  }

  /** Delivers a provider frame: a string as text, bytes as an `ArrayBuffer`. */
  receive(data: string | Uint8Array): void {
    this.dispatch("message", {
      data: data instanceof Uint8Array ? data.slice().buffer : data,
    });
  }

  /** The text frames the adapter sent, parsed as JSON. */
  sentJson(): readonly JsonFrame[] {
    return this.sent.flatMap((frame) =>
      frame instanceof Uint8Array ? [] : [jsonFrameSchema.parse(JSON.parse(frame))],
    );
  }

  /** The binary frames the adapter sent. */
  sentBinary(): readonly Uint8Array[] {
    return this.sent.flatMap((frame) => (frame instanceof Uint8Array ? [frame] : []));
  }

  private dispatch(type: string, event: SocketFrame): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

/** Replaces the global `WebSocket` with the fake, returning a function that restores it. */
export function installFakeWebSocket(): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  FakeWebSocket.instances = [];
  Object.defineProperty(globalThis, "WebSocket", {
    value: FakeWebSocket,
    configurable: true,
    writable: true,
  });
  return () => {
    // Node 22+ always defines the global, so there is always a descriptor to restore.
    if (original !== undefined) Object.defineProperty(globalThis, "WebSocket", original);
  };
}

/** The only socket an adapter opened, failing the test if there is not exactly one. */
export function onlySocket(): FakeWebSocket {
  const [socket, ...rest] = FakeWebSocket.instances;
  if (socket === undefined || rest.length > 0) {
    throw new Error(`expected one socket, found ${FakeWebSocket.instances.length}`);
  }
  return socket;
}

/**
 * Reads events from a stream until it has `count` of them.
 *
 * Bounded by the count rather than by the stream ending, because a live session's
 * stream only ends when its socket closes.
 */
export async function take<T>(stream: AsyncIterable<T>, count: number): Promise<readonly T[]> {
  // `next()` by hand rather than `for await` with a `break`: breaking calls the
  // iterator's `return`, which would end the adapter's event stream for good and
  // leave nothing for the next read in the same test.
  const iterator = stream[Symbol.asyncIterator]();
  const read = async (taken: readonly T[]): Promise<readonly T[]> => {
    if (taken.length >= count) return taken;
    const next = await iterator.next();
    if (next.done === true) return taken;
    return read([...taken, next.value]);
  };
  return read([]);
}

/** One request an adapter made through the stubbed `fetch`. */
export type RecordedRequest = {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
};

/** The stubbed `fetch`'s request log, and how to put the real one back. */
export type FetchStub = { readonly requests: RecordedRequest[]; readonly restore: () => void };

/**
 * Replaces the global `fetch` with one that answers every request with `body` as
 * JSON, recording what was asked.
 */
export function stubFetch(body: JsonFrame, status = 200): FetchStub {
  const original = globalThis.fetch;
  const requests: RecordedRequest[] = [];
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: input instanceof Request ? input.url : String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return {
    requests,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

/** Recorded provider frames as the async stream a socket would deliver them in. */
export async function* replay(frames: readonly string[]): AsyncIterable<string> {
  yield* frames;
}

/** Waits for pending timers and microtasks, so queued frames have been delivered. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
