import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import {
  openSocketWithHeaders,
  providerFetch,
  socketMessages,
  socketOpen,
  type SocketFrame,
} from "./http";

describe("providerFetch rejection copy", () => {
  it("points a rejected credential at Connections, where providers live", async () => {
    const server = createServer((_request, response) => {
      response.statusCode = 401;
      response.end("nope");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      // SAFETY: the server listens on a TCP port, so `address()` is an AddressInfo, not a pipe string.
      const { port } = server.address() as AddressInfo;
      const result = await providerFetch({ url: `http://127.0.0.1:${port}/`, providerId: "acme" });
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(
          result.error.message,
          "acme rejected the credentials. Reconnect the provider in Connections.",
        );
      }
    } finally {
      server.close();
    }
  });
});

describe("openSocketWithHeaders", () => {
  it("sends the headers on the handshake and opens", async () => {
    const seen: (string | undefined)[] = [];
    const upgraded: Duplex[] = [];
    const server = createServer();
    server.on("upgrade", (request, socket) => {
      seen.push(request.headers.authorization);
      upgraded.push(socket);
      const accept = createHash("sha1")
        .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      // SAFETY: the server listens on a TCP port, so `address()` is an AddressInfo, not a pipe string.
      const { port } = server.address() as AddressInfo;
      const socket = openSocketWithHeaders(`ws://127.0.0.1:${port}/`, {
        Authorization: "Bearer test-key",
      });
      const opened = await socketOpen(socket, "acme");

      assert.equal(opened.ok, true);
      assert.deepEqual(seen, ["Bearer test-key"]);
    } finally {
      // An upgraded socket leaves the server's tracking, so `server.close` alone waits on it.
      for (const socket of upgraded) socket.destroy();
      server.close();
    }
  });
});

/**
 * Tests for the socket-to-iterable bridge.
 *
 * Every case here is a frame shape that was, or could be, silently dropped. That is
 * the failure mode worth testing: a dropped frame produces a call that connects, runs,
 * and carries no audio, with nothing logged — because dropping was the documented
 * behaviour for an unrecognised shape.
 *
 * No cast anywhere below, which is the point of `MessageSocket` being structural. The
 * earlier version of this file asserted its fake through `as unknown as WebSocket`,
 * and that assertion is exactly what hid the `Buffer` bug from the type system in the
 * first place.
 */

type Listener = (event: SocketFrame) => void;

/**
 * Every shape a socket can hand over, named rather than left as `unknown`.
 *
 * This union *is* the contract under test: `socketMessages` has to admit the first
 * three, copy out of the third, and skip the fourth. Naming them makes the test's
 * inputs a closed set, so a shape nobody considered cannot be emitted by accident —
 * which is how the `Buffer` case went missing to begin with.
 */
type DeliverableFrame =
  | string
  | ArrayBuffer
  | Uint8Array
  /** Blob-like: the shape a browser sends when `binaryType` was left at its default. */
  | { readonly size: number; readonly type: string }
  /** A close event carries no data. */
  | undefined;

/** A socket a test drives by hand, satisfying `MessageSocket` without assertion. */
function fakeSocket() {
  const listeners = new Map<string, Listener[]>();
  let isClosed = false;

  return {
    socket: {
      // 1 is OPEN. Named as a literal because the test is asserting behaviour at that
      // state rather than reading the constant under test.
      readyState: 1,
      close: () => {
        isClosed = true;
      },
      addEventListener: (type: string, listener: Listener) => {
        const existing = listeners.get(type) ?? [];
        existing.push(listener);
        listeners.set(type, existing);
      },
    },
    emit: (type: string, data: DeliverableFrame) => {
      for (const listener of listeners.get(type) ?? []) listener({ data });
    },
    closed: () => isClosed,
  };
}

/**
 * The bytes of a yielded binary frame.
 *
 * Takes `ArrayBuffer` rather than the yielded union, so the call site's narrowing is
 * what proves the frame was binary. A `typeof` check in here would be this helper
 * guessing at a shape the caller already knows.
 */
function bytesOf(frame: ArrayBuffer): number[] {
  return [...new Uint8Array(frame)];
}

/**
 * Narrows a yielded frame to its binary form, failing the test if it is not.
 *
 * `assert.ok` rather than a thrown string, so a text frame arriving where bytes were
 * expected reads as a failed assertion rather than an error in the harness.
 */
function binaryFrame(frame: string | ArrayBuffer | undefined): ArrayBuffer {
  assert.ok(frame instanceof ArrayBuffer, "expected a binary frame");
  return frame;
}

/**
 * Collects what the iterable yields for a set of frames.
 *
 * Frames are emitted before iteration starts on purpose: a provider can send its
 * first frame before the consumer's `for await` runs, and buffering from the moment
 * the socket opens is what stops the first frame of every call being lost.
 */
async function collect(
  frames: readonly DeliverableFrame[],
  limit = frames.length,
): Promise<(string | ArrayBuffer)[]> {
  const { socket, emit } = fakeSocket();
  const messages = socketMessages(socket, new AbortController().signal);

  for (const frame of frames) emit("message", frame);
  emit("close", undefined);

  const received: (string | ArrayBuffer)[] = [];
  for await (const message of messages) {
    received.push(message);
    if (received.length >= limit) break;
  }
  return received;
}

describe("socketMessages frame shapes", () => {
  it("passes a text frame through", async () => {
    const received = await collect(['{"event":"media"}']);
    assert.deepEqual(received, ['{"event":"media"}']);
  });

  it("passes an ArrayBuffer through", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const received = await collect([bytes.buffer]);
    assert.equal(received.length, 1);
    assert.deepEqual(bytesOf(binaryFrame(received[0])), [1, 2, 3, 4]);
  });

  it("accepts a Node Buffer, which is what `ws` actually delivers", async () => {
    // The regression this file exists for. A `Buffer` is a `Uint8Array`, so it is
    // neither a string nor an `ArrayBuffer` — the two shapes the original guard
    // admitted. Every frame from a `ws` socket was therefore dropped, with no error,
    // and a call ran to completion in silence.
    const received = await collect([Buffer.from([9, 8, 7])]);

    assert.equal(received.length, 1, "a Buffer frame must not be dropped");
    assert.deepEqual(bytesOf(binaryFrame(received[0])), [9, 8, 7]);
  });

  it("copies a pooled Buffer's own bytes, not the whole pool", async () => {
    // The second half of the same bug. Node allocates small Buffers as views into a
    // shared pool, so `buffer` is the entire pool with this frame at some
    // `byteOffset`. Handing that on yields kilobytes of unrelated audio rather than
    // the frame — audio that flows and is not what the caller said.
    const pool = new Uint8Array([0, 0, 0, 42, 43, 44, 0, 0]);
    const framed = Buffer.from(pool.buffer, 3, 3);

    assert.equal(framed.byteOffset, 3, "the fixture must actually be offset");
    assert.ok(framed.buffer.byteLength > framed.byteLength, "and must share a larger store");

    const received = await collect([framed]);
    assert.equal(received.length, 1);
    assert.deepEqual(bytesOf(binaryFrame(received[0])), [42, 43, 44], "the frame's own bytes only");
  });

  it("decouples the yielded buffer from later writes to the pool", async () => {
    // A copy rather than a window: `ws` reuses its pool for the next frame, so a
    // yielded view would mutate under the consumer between one turn and the next.
    const pool = Buffer.from([1, 2, 3, 4]);
    const received = await collect([pool]);
    pool.fill(0);

    assert.deepEqual(
      bytesOf(binaryFrame(received[0])),
      [1, 2, 3, 4],
      "the yielded bytes must survive the pool being overwritten",
    );
  });

  it("drops a Blob-like frame rather than guessing", async () => {
    // Reading a Blob is async, and awaiting here would reorder frames against the
    // queue. Every adapter requests `arraybuffer`, so this shape means a
    // misconfigured socket.
    const received = await collect([{ size: 3, type: "" }, "after"], 1);
    assert.deepEqual(received, ["after"], "the unknown shape is skipped, the next frame is not");
  });

  it("buffers frames that arrive before iteration begins", async () => {
    const received = await collect(["first", "second"]);
    assert.deepEqual(received, ["first", "second"]);
  });
});

describe("socketMessages termination", () => {
  it("ends when the socket closes while a consumer is waiting", async () => {
    // The close has to resolve the pending promise, not leave it hanging, or the
    // call's task never finishes and the worker leaks it.
    const { socket, emit } = fakeSocket();
    const messages = socketMessages(socket, new AbortController().signal);

    const drained = (async () => {
      const seen: (string | ArrayBuffer)[] = [];
      for await (const message of messages) seen.push(message);
      return seen;
    })();

    // Let the consumer reach its await on an empty queue before closing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    emit("close", undefined);

    assert.deepEqual(await drained, []);
  });

  it("ends when the signal aborts, and closes the socket", async () => {
    // Closing matters as much as ending: an abandoned open socket keeps billing a
    // provider after the call has gone.
    const { socket, closed } = fakeSocket();
    const controller = new AbortController();
    const messages = socketMessages(socket, controller.signal);

    const drained = (async () => {
      const seen: (string | ArrayBuffer)[] = [];
      for await (const message of messages) seen.push(message);
      return "ended";
    })();

    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    assert.equal(await drained, "ended");
    assert.equal(closed(), true, "the socket must be closed on abort");
  });
});
