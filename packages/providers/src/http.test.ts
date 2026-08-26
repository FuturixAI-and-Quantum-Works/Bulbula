import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { socketMessages } from "./http";

/**
 * Tests for the socket-to-iterable bridge.
 *
 * Every case here is a frame shape that was, or could be, silently dropped. That is
 * the failure mode worth testing: a dropped frame produces a call that connects, runs,
 * and carries no audio, with nothing logged — because dropping was the documented
 * behaviour for an unrecognised shape.
 */

/** The five members `socketMessages` uses, and nothing else. */
type Listener = (event: { data: unknown }) => void;

function fakeSocket() {
  const listeners = new Map<string, Listener[]>();
  return {
    socket: {
      readyState: 1,
      close: () => {},
      addEventListener: (type: string, listener: Listener) => {
        const existing = listeners.get(type) ?? [];
        existing.push(listener);
        listeners.set(type, existing);
      },
      removeEventListener: () => {},
    },
    /** Delivers one frame, as the runtime would. */
    emit: (type: string, data: unknown) => {
      for (const listener of listeners.get(type) ?? []) listener({ data });
    },
  };
}

/**
 * Collects what the iterable yields for a set of frames.
 *
 * Frames are emitted before iteration starts on purpose: a provider can send its
 * first frame before the consumer's `for await` runs, and buffering from the moment
 * the socket opens is what stops the first frame of every call being lost.
 */
async function collect(
  frames: readonly unknown[],
  limit = frames.length,
): Promise<(string | ArrayBuffer)[]> {
  const { socket, emit } = fakeSocket();
  // SAFETY: the fake implements exactly the surface `socketMessages` uses. A full DOM
  // `WebSocket` cannot be constructed in Node, and widening the parameter to the used
  // surface is the fix noted in the engine's media bridge.
  const messages = socketMessages(socket as unknown as WebSocket, new AbortController().signal);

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
    assert.deepEqual([...new Uint8Array(received[0] as ArrayBuffer)], [1, 2, 3, 4]);
  });

  it("accepts a Node Buffer, which is what `ws` actually delivers", async () => {
    // The regression this file exists for. A `Buffer` is a `Uint8Array`, so it is
    // neither a string nor an `ArrayBuffer` — the two shapes the original guard
    // admitted. Every frame from a `ws` socket was therefore dropped, with no error,
    // and a call ran to completion in silence.
    const buffer = Buffer.from([9, 8, 7]);
    const received = await collect([buffer]);

    assert.equal(received.length, 1, "a Buffer frame must not be dropped");
    assert.deepEqual([...new Uint8Array(received[0] as ArrayBuffer)], [9, 8, 7]);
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
    assert.deepEqual(
      [...new Uint8Array(received[0] as ArrayBuffer)],
      [42, 43, 44],
      "the frame's own bytes only",
    );
  });

  it("decouples the yielded buffer from later writes to the pool", async () => {
    // A copy rather than a window: `ws` reuses its pool for the next frame, so a
    // yielded view would mutate under the consumer between one turn and the next.
    const pool = Buffer.from([1, 2, 3, 4]);
    const received = await collect([pool]);
    pool.fill(0);

    assert.deepEqual(
      [...new Uint8Array(received[0] as ArrayBuffer)],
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
    // SAFETY: as above — the fake implements the surface actually used.
    const messages = socketMessages(socket as unknown as WebSocket, new AbortController().signal);

    const drained = (async () => {
      const seen: unknown[] = [];
      for await (const message of messages) seen.push(message);
      return seen;
    })();

    // Let the consumer reach its await on an empty queue before closing.
    await new Promise((resolve) => setTimeout(resolve, 0));
    emit("close", undefined);

    assert.deepEqual(await drained, []);
  });

  it("ends when the signal aborts", async () => {
    const { socket } = fakeSocket();
    const controller = new AbortController();
    // SAFETY: as above.
    const messages = socketMessages(socket as unknown as WebSocket, controller.signal);

    const drained = (async () => {
      for await (const _message of messages) {
        // Nothing is emitted; the abort is what must end this loop.
      }
      return "ended";
    })();

    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    assert.equal(await drained, "ended");
  });
});
