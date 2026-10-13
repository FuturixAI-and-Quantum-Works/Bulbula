/**
 * The audio arithmetic of a browser test call, with no browser in it.
 *
 * The microphone arrives at whatever rate the device runs, usually 48000Hz, as Float32.
 * The engine wants 16kHz mono linear16 in base64, and sends the same back. Everything that
 * converts between the two lives here as plain functions over typed arrays, so it can be
 * tested without an AudioContext.
 */

/** The rate both directions of the media socket use. */
export const WIRE_SAMPLE_RATE = 16000;

/** Samples in one 20ms frame at the wire rate. */
export const FRAME_SAMPLES = 320;

/** Duration of one frame in milliseconds. */
export const FRAME_MS = 20;

/**
 * Lowers the sample rate by averaging, carrying state across blocks.
 *
 * Each output sample is the mean of the input span it covers, with fractional weight at
 * the edges. Keeping every Nth sample instead folds everything above the new Nyquist back
 * into the speech band as a hiss, and averaging is a low-pass that removes most of it.
 * The mic delivers 128-sample blocks, which do not divide evenly into 44100 / 16000, so
 * the unconsumed tail and the fractional position are kept for the next block.
 */
export class Downsampler {
  private readonly ratio: number;
  private pending = new Float32Array(0);
  /** Where the next output sample starts, in samples from the start of `pending`. */
  private position = 0;

  constructor(inputRate: number, outputRate: number = WIRE_SAMPLE_RATE) {
    this.ratio = inputRate / outputRate;
  }

  push(block: Float32Array): Float32Array {
    const buffer = new Float32Array(this.pending.length + block.length);
    buffer.set(this.pending);
    buffer.set(block, this.pending.length);

    const output: number[] = [];
    let position = this.position;
    while (position + this.ratio <= buffer.length) {
      const end = position + this.ratio;
      let sum = 0;
      for (let index = Math.floor(position); index < end; index += 1) {
        const overlap = Math.min(index + 1, end) - Math.max(index, position);
        sum += (buffer[index] ?? 0) * overlap;
      }
      output.push(sum / this.ratio);
      position = end;
    }

    const consumed = Math.floor(position);
    this.pending = buffer.slice(consumed);
    this.position = position - consumed;
    return Float32Array.from(output);
  }
}

/** Collects samples and hands them back in exact frames. */
export class Framer {
  private pending = new Int16Array(0);

  constructor(private readonly frameSamples: number = FRAME_SAMPLES) {}

  push(samples: Int16Array): Int16Array[] {
    const buffer = new Int16Array(this.pending.length + samples.length);
    buffer.set(this.pending);
    buffer.set(samples, this.pending.length);

    const frames: Int16Array[] = [];
    let offset = 0;
    while (offset + this.frameSamples <= buffer.length) {
      frames.push(buffer.slice(offset, offset + this.frameSamples));
      offset += this.frameSamples;
    }
    this.pending = buffer.slice(offset);
    return frames;
  }
}

/** Float samples in [-1, 1] to signed 16-bit, clamped so a hot mic clips instead of wrapping. */
export function floatToInt16(samples: Float32Array): Int16Array {
  const output = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index] ?? 0));
    output[index] = Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
  }
  return output;
}

/** Little-endian 16-bit bytes to float samples. A trailing odd byte is ignored. */
export function int16BytesToFloat(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const output = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let index = 0; index < output.length; index += 1) {
    const sample = view.getInt16(index * 2, true);
    // The inverse of `floatToInt16`, which scales each sign by its own extreme.
    output[index] = sample < 0 ? sample / 0x8000 : sample / 0x7fff;
  }
  return output;
}

export function int16ToBytes(samples: Int16Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(index * 2, samples[index] ?? 0, true);
  }
  return bytes;
}

const BASE64_CHUNK = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK));
  }
  return btoa(binary);
}

/** Decodes base64, or returns undefined when the text is not valid base64. */
export function base64ToBytes(text: string): Uint8Array | undefined {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return undefined;
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/**
 * How loud a block is, 0 to 1, for the orb.
 *
 * Speech sits far below full scale (a normal voice has an RMS around 0.05 to 0.15), so the
 * raw value would barely move the orb. The gain stretches that range, and the result is
 * clamped.
 */
const LEVEL_GAIN = 4;

export function rmsLevel(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumOfSquares = 0;
  for (const sample of samples) {
    sumOfSquares += sample * sample;
  }
  return Math.min(1, Math.sqrt(sumOfSquares / samples.length) * LEVEL_GAIN);
}
