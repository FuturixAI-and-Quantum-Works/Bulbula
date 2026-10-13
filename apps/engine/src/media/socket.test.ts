import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { z } from "zod";
import { bridgeSocket, type AdapterSocket, type WsSocket } from "./socket.js";

/** How a `close` call arrived, so the test can assert its arguments. */
type CloseCall = {
  readonly code: number | undefined;
  readonly reason: string | undefined;
};

/**
 * A stand-in for a `ws` socket.
 *
 * An `EventEmitter`, because that is what makes the bug this module exists to prevent
 * reproducible: `ws` emits `("message", data, isBinary)` with `data` as a Node `Buffer`,
 * and `socketMessages` in `@voxai/providers` accepts only `string` and `ArrayBuffer`. A
 * fake that emitted DOM events would test nothing.
 *
 * No cast is needed to pass this to `bridgeSocket`, because `WsSocket` names only the five
 * members the bridge touches. That is the point of declaring it structurally: a cast here
 * would hide a member the bridge reaches for and the fake does not have, and the failure
 * would surface on a live call rather than in this file.
 */
class FakeSocket extends EventEmitter implements WsSocket {
  readyState = 1;
  readonly sent: (string | Uint8Array)[] = [];
  closedWith: CloseCall | null = null;

  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
    this.readyState = 3;
  }
}

/** Both halves of a bridged pair. */
type Bridged = {
  readonly socket: FakeSocket;
  readonly adapter: AdapterSocket;
};

/** Bridges a fake socket, returning both halves. */
function bridged(): Bridged {
  const socket = new FakeSocket();
  return { socket, adapter: bridgeSocket(socket) };
}

/**
 * The two frame shapes `socketMessages` accepts, as schemas.
 *
 * The assertions below check which of the two the bridge produced, and that is precisely
 * the distinction the whole module exists to get right — so it is worth checking with a
 * parser rather than a `typeof`, which is what `no-runtime-typeof` asks for anyway. A
 * frame that matches neither is the silent-drop bug.
 */
const textFrameSchema = z.string();
const binaryFrameSchema = z.instanceof(ArrayBuffer);

/**
 * What the bridge handed a listener.
 *
 * The optional `unknown` mirrors `AdapterListener`'s own `data`, which is how the DOM types
 * a `MessageEvent`. Named rather than left bare so the helpers below take a domain type,
 * per `no-unknown-parameters`.
 */
type ReceivedFrame = { data?: unknown };

/** The bytes of a binary frame, or null when the frame was not binary. */
function frameBytes(frame: ReceivedFrame | undefined): readonly number[] | null {
  const parsed = binaryFrameSchema.safeParse(frame?.data);
  return parsed.success ? [...new Uint8Array(parsed.data)] : null;
}

/** The text of a text frame, or null when the frame was not text. */
function frameText(frame: ReceivedFrame | undefined): string | null {
  const parsed = textFrameSchema.safeParse(frame?.data);
  return parsed.success ? parsed.data : null;
}

/** Collects every frame the bridge delivers. */
function collect(adapter: AdapterSocket): readonly ReceivedFrame[] {
  const received: ReceivedFrame[] = [];
  adapter.addEventListener("message", (event) => received.push(event));
  return received;
}

test("a text frame reaches the adapter as a string", () => {
  // The bug: `ws` delivers text as a Buffer, which is neither a string nor an
  // ArrayBuffer, so `socketMessages` drops it. The socket connects, the carrier streams,
  // and the engine sees nothing — with no error anywhere.
  const { socket, adapter } = bridged();
  const received = collect(adapter);

  socket.emit("message", Buffer.from('{"event":"start"}', "utf8"), false);

  assert.equal(received.length, 1);
  assert.equal(frameText(received[0]), '{"event":"start"}');
});

test("a binary frame reaches the adapter as an ArrayBuffer", () => {
  const { socket, adapter } = bridged();
  const received = collect(adapter);

  socket.emit("message", Buffer.from([0x01, 0x02, 0x03]), true);

  assert.deepEqual(frameBytes(received[0]), [1, 2, 3]);
  // Not a string: a binary frame arriving as text would be decoded as UTF-8 and mangle
  // every byte above 0x7f, which is most of a μ-law audio frame.
  assert.equal(frameText(received[0]), null);
});

test("a binary frame is copied out of Node's shared buffer pool", () => {
  // `Buffer` is a view over a pooled ArrayBuffer at a non-zero offset. Handing `.buffer`
  // straight to a `DataView` or `Int16Array` — which the transcode path in `audio.ts`
  // does — reads the wrong bytes and yields audio that flows and is noise.
  const pool = Buffer.alloc(64);
  pool.fill(0xff);
  const view = pool.subarray(16, 20);
  view.set([0x0a, 0x0b, 0x0c, 0x0d]);
  assert.notEqual(view.byteOffset, 0, "the fixture must be an offset view to be meaningful");

  const { socket, adapter } = bridged();
  const received = collect(adapter);

  socket.emit("message", view, true);

  // Exactly the frame's own bytes and nothing else, so reading `.buffer` at offset zero is
  // safe. A view handed through unchanged would carry all 64 pooled bytes.
  assert.deepEqual(frameBytes(received[0]), [10, 11, 12, 13]);
});

test("a fragmented binary frame is reassembled in order", () => {
  // `RawData` is `Buffer[]` when a message was not reassembled, which is what a large
  // audio chunk becomes under load — the case least likely to appear in testing and most
  // likely to be a call that has gone quiet.
  const { socket, adapter } = bridged();
  const received = collect(adapter);

  socket.emit("message", [Buffer.from([1, 2]), Buffer.from([3, 4])], true);

  assert.deepEqual(frameBytes(received[0]), [1, 2, 3, 4]);
});

test("removeEventListener really stops the listener", () => {
  // Twilio's `attachMediaSocket` removes its `start`-frame listener once it has the stream
  // id. Because the bridge registers a wrapper rather than the listener itself, removal
  // only works if the wrapper is remembered — otherwise every frame is parsed twice for
  // the rest of the call.
  const { socket, adapter } = bridged();
  let count = 0;
  const listener = () => {
    count += 1;
  };

  adapter.addEventListener("message", listener);
  socket.emit("message", Buffer.from("a"), false);
  adapter.removeEventListener("message", listener);
  socket.emit("message", Buffer.from("b"), false);

  assert.equal(count, 1);
  assert.equal(socket.listenerCount("message"), 0);
});

test("close and error listeners are tracked separately", () => {
  // `socketMessages` registers the same `finish` function for both `close` and `error`.
  // One shared key would unregister both when the adapter removed either, and the
  // consumer's pending `next()` would then hang for the life of the process.
  const { socket, adapter } = bridged();
  let calls = 0;
  const finish = () => {
    calls += 1;
  };

  adapter.addEventListener("close", finish);
  adapter.addEventListener("error", finish);
  adapter.removeEventListener("close", finish);

  socket.emit("close");
  socket.emit("error");

  assert.equal(calls, 1);
});

test("readyState is read live rather than captured", () => {
  // The adapters check `readyState` immediately before every send. A value snapshotted at
  // bridge time would report OPEN for the rest of a call that had already closed.
  const { socket, adapter } = bridged();
  assert.equal(adapter.readyState, 1);

  socket.readyState = 3;
  assert.equal(adapter.readyState, 3);
});

test("a send on a closed socket is dropped rather than thrown", () => {
  // `writeAudio` returns `Promise<void>` with no error channel, and a call that ended
  // while audio was in flight is ordinary rather than a failure.
  const { socket, adapter } = bridged();
  socket.readyState = 3;

  adapter.send("late audio");

  assert.deepEqual(socket.sent, []);
});

test("a binary send reaches the socket as bytes, for Vonage's audio frames", () => {
  const { socket, adapter } = bridged();
  const frame = new Uint8Array([1, 2, 3, 4]);
  adapter.send(frame);
  assert.deepEqual(socket.sent, [frame]);
});

test("a send on an open socket reaches the socket", () => {
  const { socket, adapter } = bridged();
  adapter.send('{"event":"media"}');
  assert.deepEqual(socket.sent, ['{"event":"media"}']);
});

test("close passes its code and reason through", () => {
  // Twilio's hangup path closes with 1000, which is what ends the `<Connect><Stream>` verb
  // and makes the carrier hang up.
  const { socket, adapter } = bridged();
  adapter.close(1000, "hangup");
  assert.deepEqual(socket.closedWith, { code: 1000, reason: "hangup" });
});

test("closing twice does not reach the socket a second time", () => {
  const { socket, adapter } = bridged();
  adapter.close(1000, "hangup");
  adapter.close(1000, "again");
  assert.equal(socket.closedWith?.reason, "hangup");
});
