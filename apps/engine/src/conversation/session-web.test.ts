import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mock, test } from "node:test";
import {
  agentConfigSchema,
  appError,
  audioProfileFor,
  defaultAgentConfig,
  err,
  webServerFrameSchema,
  type WebClientFrame,
  type WebServerFrame,
} from "@voxai/core";
import { webAdapter } from "@voxai/providers";
import type { TurnRecord } from "../store/call.js";

/**
 * A browser test call end to end: the real web adapter on one side, the stub providers on the
 * other, and the conversation loop between them. Only the transcript store is replaced.
 */

const persisted: TurnRecord[] = [];

mock.module("../store/call.js", {
  namedExports: {
    appendTurn: async (turn: TurnRecord) => {
      persisted.push(turn);
    },
  },
});

const { runSession } = await import("./session.js");
const { stubProviders } = await import("./stub-providers.js");
const { bridgeMediaSocket } = await import("../media/socket.js");

/** The engine's end of a `ws` socket, as `bridgeMediaSocket` drives it. */
class FakeWsSocket extends EventEmitter {
  readyState = 1;
  readonly sent: WebServerFrame[] = [];

  send(data: string | Uint8Array): void {
    this.sent.push(webServerFrameSchema.parse(JSON.parse(String(data))));
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close");
  }

  /** A text frame from the browser. */
  receive(frame: WebClientFrame): void {
    this.emit("message", Buffer.from(JSON.stringify(frame)), false);
  }
}

const sampleRate = 16_000;
const frameMs = 20;

/** One 20ms frame of 16kHz linear16, base64: a loud sine, or silence. */
function audioFrame(isLoud: boolean): string {
  const samples = (sampleRate * frameMs) / 1000;
  const bytes = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    const value = isLoud ? Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 0.5 * 32767 : 0;
    bytes.writeInt16LE(Math.round(value), index * 2);
  }
  return bytes.toString("base64");
}

const loud = audioFrame(true);
const quiet = audioFrame(false);

async function waitFor(what: string, condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    // eslint-disable-next-line no-await-in-loop -- polling the socket's sent frames
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("a browser call runs on the web adapter and stub providers, live events included", async () => {
  const socket = new FakeWsSocket();
  const controller = new AbortController();
  const media = webAdapter.attachMediaSocket({
    socket: bridgeMediaSocket(socket),
    signal: controller.signal,
  });

  // Configured for Twilio on purpose: the media leg is a browser, and its audio must follow
  // the call row's provider rather than the agent's.
  const config = agentConfigSchema.parse({
    ...defaultAgentConfig,
    telephonyProvider: "twilio",
    synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "tone", bufferSize: 20 },
    conversation: {
      ...defaultAgentConfig.conversation,
      welcomeMessage: "Hello from the stub.",
      welcomeMessageDelayMs: 0,
    },
  });

  const outcome = runSession({
    callId: "call-web-1",
    workspaceId: "workspace-1",
    direction: "web",
    config,
    basePrompt: "You are a test agent.",
    localizedPrompts: {},
    variables: {},
    tools: [],
    media,
    mediaAudio: audioProfileFor("web"),
    providers: stubProviders,
    callControl: {
      transfer: async () =>
        err(appError("invalid_state", "A browser call has no carrier to transfer through.")),
      mediaStarted: () => {},
    },
    signal: controller.signal,
  });

  let clock = 0;
  const speak = (frames: number, isLoud: boolean) => {
    for (let index = 0; index < frames; index += 1) {
      socket.receive({
        event: "media",
        media: { timestamp: clock, payload: isLoud ? loud : quiet },
      });
      clock += frameMs;
    }
  };
  const sentOf = <Event extends WebServerFrame["event"]>(event: Event) =>
    socket.sent.filter(
      (frame): frame is Extract<WebServerFrame, { event: Event }> => frame.event === event,
    );
  const turns = () => sentOf("turn").map((frame) => frame.turn);

  socket.receive({ event: "start", callId: "call-web-1", streamId: "stream-1" });
  await waitFor("the greeting's audio", () => sentOf("media").length > 0);

  const greeting = Buffer.from(sentOf("media")[0]?.media.payload ?? "", "base64");
  assert.equal(greeting.byteLength, 640, "20ms of 16kHz linear16, not 8kHz μ-law");

  speak(15, true);
  speak(30, false);
  // Three lines: the greeting, the caller, and the agent's first reply.
  await waitFor("the agent's first reply", () => turns().length >= 3);

  assert.ok(
    sentOf("user_speech").some((frame) => frame.text.startsWith("Speaking")),
    "partials reach the browser while the caller talks",
  );
  const [greetingTurn, userTurn, agentTurn] = turns();
  assert.equal(greetingTurn?.role, "agent", "the greeting is the first line of the transcript");
  assert.equal(greetingTurn?.sequence, 0);
  assert.deepEqual(userTurn, {
    sequence: 1,
    role: "user",
    text: "I spoke for 0.3 seconds.",
    interrupted: false,
  });
  assert.equal(agentTurn?.text, 'This is the stub model. You said: "I spoke for 0.3 seconds."');
  assert.equal(agentTurn?.sequence, 2);
  assert.ok(agentTurn?.latency !== undefined, "a fully measured agent turn carries its latency");
  assert.ok(Number.isInteger(agentTurn.latency.totalMs));

  const firstReplyAt = socket.sent.findIndex((frame) => frame.event === "turn");
  await waitFor("the first reply to finish playing", () =>
    socket.sent.slice(firstReplyAt).some((frame) => frame.event === "mark"),
  );

  speak(10, true);
  speak(30, false);
  await waitFor("the second user turn", () => turns().length === 4);
  const mediaBeforeReply = sentOf("media").length;
  await waitFor("the second reply's audio", () => sentOf("media").length > mediaBeforeReply);

  const clearsBefore = sentOf("clear").length;
  speak(10, true);
  await waitFor("the barge-in", () => sentOf("clear").length > clearsBefore);
  speak(30, false);

  socket.receive({ event: "stop" });
  const result = await outcome;

  assert.equal(result.hangupReason, "caller_hangup");
  assert.deepEqual(sentOf("ended").at(-1)?.ended, {
    status: "completed",
    hangupReason: "caller_hangup",
  });
  assert.equal(socket.sent.at(-1)?.event, "ended", "nothing is sent after the call ends");
  assert.deepEqual(
    persisted.map((turn) => turn.sequence),
    turns().map((turn) => turn.sequence),
    "every published turn was persisted first",
  );
});
