import { z } from "zod";
import type { WebClientFrame, WebServerFrame } from "@voxai/core";
import type { TestCallEvent } from "./call-state";
import type { EngineWebCallResult } from "./engine-web-call";
import type { TestCallFailure } from "./failure";
import { loadCaptureWorklet, requestMicrophone, startCapture, type Capture } from "./microphone";
import {
  base64ToBytes,
  bytesToBase64,
  Downsampler,
  floatToInt16,
  FRAME_MS,
  Framer,
  int16BytesToFloat,
  int16ToBytes,
} from "./pcm";
import { AgentPlayback } from "./playback";
import { parseServerFrame } from "./server-frame";
import type { TranscriptEvent } from "./transcript";

/**
 * One browser test call, from the Start click to teardown.
 *
 * This is the effects layer. It owns the AudioContext, the microphone, the media socket and
 * the playback queue, and reports everything the panel needs as events for the two reducers.
 * A connection is single-use: once torn down it ignores late results, such as a permission
 * prompt answered after the user already pressed End.
 *
 * Order matters in `run`. The microphone is requested before the server is contacted, so the
 * short-lived media token is not spent while a permission prompt is open.
 */

/** How often levels are sampled for the orb. Faster than the eye needs, slower than a frame. */
const LEVEL_INTERVAL_MS = 50;

export type CallLevels = {
  /** The agent's output loudness, 0 to 1. */
  readonly agent: number;
  readonly microphone: number;
  /** Agent audio is scheduled and has not finished. */
  readonly isPlaying: boolean;
};

export const silentLevels: CallLevels = { agent: 0, microphone: 0, isPlaying: false };

export type TestCallListener = {
  readonly onCall: (event: TestCallEvent) => void;
  readonly onTranscript: (event: TranscriptEvent) => void;
  readonly onMicrophone: (stream: MediaStream | undefined) => void;
  readonly onLevels: (levels: CallLevels) => void;
};

export type TestCallConnectionOptions = {
  readonly startCall: () => Promise<EngineWebCallResult>;
  readonly listener: TestCallListener;
};

export class TestCallConnection {
  /**
   * Created in the constructor, which the Start click calls synchronously. Browsers only let
   * an AudioContext run when it is created inside a user gesture.
   */
  private readonly context = new AudioContext({ latencyHint: "interactive" });
  private readonly playback: AgentPlayback;
  private stream: MediaStream | undefined;
  private capture: Capture | undefined;
  private socket: WebSocket | undefined;
  private levelTimer: ReturnType<typeof setInterval> | undefined;
  private readonly listeners = new AbortController();
  private isClosed = false;

  constructor(private readonly options: TestCallConnectionOptions) {
    void this.context.resume();
    this.playback = new AgentPlayback(this.context, (name) =>
      this.send({ event: "mark", mark: { name } }),
    );
  }

  async run(): Promise<void> {
    const { listener } = this.options;

    const microphone = await requestMicrophone();
    if (this.isClosed) {
      if (microphone.ok) {
        stopTracks(microphone.stream);
      }
      return;
    }
    if (!microphone.ok) {
      this.fail({
        kind: microphone.failure === "denied" ? "microphone_denied" : "microphone_unavailable",
      });
      return;
    }
    this.stream = microphone.stream;
    listener.onMicrophone(microphone.stream);
    listener.onCall({ type: "microphone_granted" });

    const hasWorklet = await loadCaptureWorklet(this.context);
    if (this.isClosed) {
      return;
    }
    if (!hasWorklet) {
      this.fail({ kind: "microphone_unavailable" });
      return;
    }

    let started: EngineWebCallResult;
    try {
      started = await this.options.startCall();
    } catch {
      started = {
        ok: false,
        failure: {
          kind: "engine_error",
          message: "An unexpected error stopped the call. Try again.",
        },
      };
    }
    if (this.isClosed) {
      return;
    }
    if (!started.ok) {
      this.fail(started.failure);
      return;
    }

    listener.onCall({ type: "call_created" });
    this.openSocket(started.callId, started.mediaUrl);
  }

  /** The caller pressed End. */
  hangUp(): void {
    if (this.isClosed) {
      return;
    }
    this.send({ event: "stop" });
    this.options.listener.onCall({ type: "user_hung_up" });
    this.teardown({ drainPlayback: false });
  }

  setMuted(isMuted: boolean): void {
    for (const track of this.stream?.getAudioTracks() ?? []) {
      track.enabled = !isMuted;
    }
  }

  /** Releases everything without reporting, for the panel going away. */
  dispose(): void {
    this.teardown({ drainPlayback: false });
  }

  private openSocket(callId: string, mediaUrl: string): void {
    const { listener } = this.options;

    let socket: WebSocket;
    try {
      socket = new WebSocket(mediaUrl);
    } catch {
      this.fail({ kind: "connection_lost" });
      return;
    }
    this.socket = socket;

    const { signal } = this.listeners;

    socket.addEventListener(
      "open",
      () => {
        this.send({ event: "start", callId, streamId: crypto.randomUUID() });
        this.startSendingAudio();
        this.levelTimer = setInterval(() => this.reportLevels(), LEVEL_INTERVAL_MS);
        listener.onCall({ type: "socket_opened" });
      },
      { signal },
    );
    socket.addEventListener(
      "message",
      (message: MessageEvent<unknown>) => {
        const text = z.string().safeParse(message.data);
        const frame = text.success ? parseServerFrame(text.data) : undefined;
        if (frame !== undefined) {
          this.handleFrame(frame);
        }
      },
      { signal },
    );
    socket.addEventListener(
      "close",
      () => {
        listener.onCall({ type: "socket_closed" });
        this.teardown({ drainPlayback: false });
      },
      { signal },
    );
  }

  private startSendingAudio(): void {
    if (this.stream === undefined) {
      return;
    }
    const downsampler = new Downsampler(this.context.sampleRate);
    const framer = new Framer();
    let framesSent = 0;

    this.capture = startCapture(
      this.context,
      this.stream,
      (block) => {
        for (const frame of framer.push(floatToInt16(downsampler.push(block)))) {
          this.send({
            event: "media",
            media: {
              timestamp: framesSent * FRAME_MS,
              payload: bytesToBase64(int16ToBytes(frame)),
            },
          });
          framesSent += 1;
        }
      },
      this.listeners.signal,
    );
  }

  private handleFrame(frame: WebServerFrame): void {
    const { listener } = this.options;
    switch (frame.event) {
      case "media": {
        const bytes = base64ToBytes(frame.media.payload);
        if (bytes !== undefined) {
          this.playback.enqueue(int16BytesToFloat(bytes));
          listener.onTranscript({ type: "agent_audio" });
        }
        return;
      }
      case "mark":
        this.playback.addMark(frame.mark.name);
        return;
      case "clear":
        for (const name of this.playback.clear()) {
          this.send({ event: "mark", mark: { name } });
        }
        return;
      case "hangup":
        // The engine follows with `ended` and then closes the socket.
        return;
      case "user_speech":
        listener.onTranscript({ type: "user_speech", text: frame.text });
        return;
      case "turn":
        listener.onTranscript({ type: "turn", turn: frame.turn });
        return;
      case "ended": {
        const reason =
          frame.ended.message === undefined
            ? { hangupReason: frame.ended.hangupReason }
            : { hangupReason: frame.ended.hangupReason, message: frame.ended.message };
        listener.onCall({ type: "engine_ended", reason });
        // The agent's last words may still be queued, so the context outlives the socket.
        this.teardown({ drainPlayback: true });
        return;
      }
    }
  }

  private reportLevels(): void {
    this.options.listener.onLevels({
      agent: this.playback.level(),
      microphone: this.capture?.level() ?? 0,
      isPlaying: this.playback.isPlaying(),
    });
  }

  private send(frame: WebClientFrame): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(frame));
    }
  }

  private fail(failure: TestCallFailure): void {
    this.options.listener.onCall({ type: "failed", failure });
    this.teardown({ drainPlayback: false });
  }

  private teardown(options: { readonly drainPlayback: boolean }): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;

    // Detaches the socket and capture listeners, so closing the socket below does not report
    // a lost connection for a call that is ending on purpose.
    this.listeners.abort();
    clearInterval(this.levelTimer);
    this.capture?.stop();
    if (this.stream !== undefined) {
      stopTracks(this.stream);
    }
    this.socket?.close();
    this.playback.stopMarks();

    const closeContext = () => {
      // Closing a context that is already closed rejects, and there is nothing left to do.
      void this.context.close().catch(() => undefined);
    };
    if (options.drainPlayback) {
      setTimeout(closeContext, this.playback.drainMs());
    } else {
      this.playback.clear();
      closeContext();
    }

    this.options.listener.onMicrophone(undefined);
    this.options.listener.onLevels(silentLevels);
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}
