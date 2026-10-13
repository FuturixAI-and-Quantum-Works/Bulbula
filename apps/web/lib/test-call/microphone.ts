import { rmsLevel } from "./pcm";

/**
 * The microphone half of a browser test call.
 *
 * `getUserMedia` asks for echo cancellation, noise suppression and automatic gain. Echo
 * cancellation is the one that matters most: without it the speaker's output returns
 * through the microphone and the agent hears, and interrupts, itself.
 *
 * Capture runs in an AudioWorklet that does one thing, post each input block to the main
 * thread. The worklet source is a string loaded through a Blob URL, so there is no second
 * file for the bundler to find. Downsampling and framing happen on the main thread, where
 * they are plain tested functions.
 */

const WORKLET_NAME = "voxai-capture";

const WORKLET_SOURCE = `
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      const copy = new Float32Array(channel);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor("${WORKLET_NAME}", CaptureProcessor);
`;

export type MicrophoneFailure = "denied" | "unavailable";

export type MicrophoneRequest =
  | { readonly ok: true; readonly stream: MediaStream }
  | { readonly ok: false; readonly failure: MicrophoneFailure };

/**
 * Asks for the microphone. Called before the server is contacted, so the short-lived media
 * token is not spent while the browser's permission prompt is open.
 */
export async function requestMicrophone(): Promise<MicrophoneRequest> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    return { ok: true, stream };
  } catch (error) {
    // A refusal, whether by the user or by a policy, is something the user can undo. Every
    // other failure (no device, device busy, constraints) is about the hardware.
    const isRefusal =
      error instanceof DOMException &&
      (error.name === "NotAllowedError" || error.name === "SecurityError");
    return { ok: false, failure: isRefusal ? "denied" : "unavailable" };
  }
}

/** Registers the capture worklet on a context. Returns false when the browser refuses it. */
export async function loadCaptureWorklet(context: AudioContext): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "text/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type Capture = {
  /** Reads the current microphone loudness, 0 to 1. */
  readonly level: () => number;
  readonly stop: () => void;
};

/**
 * Connects the stream to the worklet and calls `onBlock` with each block of input samples.
 * Aborting `signal` stops the delivery of blocks.
 */
export function startCapture(
  context: AudioContext,
  stream: MediaStream,
  onBlock: (block: Float32Array) => void,
  signal: AbortSignal,
): Capture {
  const source = context.createMediaStreamSource(stream);
  const worklet = new AudioWorkletNode(context, WORKLET_NAME, { numberOfOutputs: 0 });
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const scratch = new Float32Array(analyser.fftSize);

  worklet.port.addEventListener(
    "message",
    (message: MessageEvent<unknown>) => {
      if (message.data instanceof Float32Array) {
        onBlock(message.data);
      }
    },
    { signal },
  );
  // Assigning `onmessage` starts a port implicitly, and `addEventListener` does not.
  worklet.port.start();
  source.connect(worklet);
  source.connect(analyser);

  return {
    level: () => {
      analyser.getFloatTimeDomainData(scratch);
      return rmsLevel(scratch);
    },
    stop: () => {
      worklet.port.close();
      source.disconnect();
      worklet.disconnect();
    },
  };
}
