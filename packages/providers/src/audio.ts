import type { AudioEncoding } from "@voxai/core";

/**
 * Audio format translation between the telephony leg and the providers.
 *
 * Every provider spells the same two wire formats differently — Deepgram wants
 * `mulaw`, ElevenLabs wants `ulaw_8000`, Cartesia wants `{encoding: "pcm_mulaw"}`
 * — and none of them validate the combination against the bytes you actually
 * send. Passing μ-law to a decoder expecting linear16 produces audio that flows
 * and is completely unintelligible, with no error at any layer. So the mapping
 * lives here, per provider, where it can be read against the provider's docs
 * rather than inferred from a string literal three files away.
 */

/**
 * Bytes per sample on the wire.
 *
 * μ-law compresses each 14-bit sample to one byte; linear16 is two. Needed to
 * turn a byte count into a duration, which is how audio usage gets costed when a
 * provider does not report it.
 */
export function bytesPerSample(encoding: AudioEncoding): number {
  return encoding === "mulaw" ? 1 : 2;
}

/** Duration of a raw audio buffer, from its size and format. */
export function durationMsForBytes(
  byteLength: number,
  encoding: AudioEncoding,
  sampleRate: number,
): number {
  const samples = byteLength / bytesPerSample(encoding);
  return (samples / sampleRate) * 1000;
}

// ------------------------------------------------------------------ base64

/**
 * Decodes base64 without Buffer.
 *
 * Most providers hand audio over as base64 inside a JSON frame. `atob` is
 * available in Node 22 and in browsers, whereas `Buffer` is Node-only, and the
 * browser-call path runs these adapters too. `atob` returns a latin1 string
 * where each code unit is one byte, so the char-code loop is a decode rather
 * than a re-encode.
 */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Encodes bytes as base64, for providers that take audio inside a JSON frame. */
export function bytesToBase64(bytes: Uint8Array): string {
  // Chunked because `String.fromCharCode(...bytes)` spreads every byte as an
  // argument, and a full utterance of 8kHz audio overflows the call stack.
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/** Normalises whatever a WebSocket handed us into bytes. */
export function frameToBytes(frame: string | ArrayBuffer): Uint8Array {
  return frame instanceof ArrayBuffer ? new Uint8Array(frame) : base64ToBytes(frame);
}

// -------------------------------------------------------- format vocabularies

/** Deepgram's `encoding` query parameter, on both Listen and Speak. */
export function deepgramEncoding(encoding: AudioEncoding): string {
  return encoding === "mulaw" ? "mulaw" : "linear16";
}

/**
 * ElevenLabs' `output_format`, which fuses encoding and rate into one token.
 *
 * ElevenLabs serves μ-law only at 8kHz, which is exactly the telephony case, and
 * PCM only at a fixed set of rates that does not include 8kHz on every model.
 * Anything outside the table falls back to 16kHz PCM rather than guessing a
 * token the API will reject, and the caller resamples.
 */
export function elevenLabsOutputFormat(encoding: AudioEncoding, sampleRate: number): string {
  if (encoding === "mulaw") {
    // The only μ-law rate ElevenLabs offers. A non-8k μ-law request is a caller
    // bug, and serving 8k is closer to right than failing the call.
    return "ulaw_8000";
  }
  const pcmRates = new Set([8000, 16000, 22050, 24000, 44100]);
  return pcmRates.has(sampleRate) ? `pcm_${sampleRate}` : "pcm_16000";
}

/** Cartesia's `output_format` object. `raw` because a WAV header in a phone stream clicks. */
export function cartesiaOutputFormat(encoding: AudioEncoding, sampleRate: number) {
  return {
    container: "raw",
    encoding: encoding === "mulaw" ? "pcm_mulaw" : "pcm_s16le",
    sample_rate: sampleRate,
  } as const;
}

// ------------------------------------------------------------- resampling

/**
 * μ-law codec tables, per ITU-T G.711.
 *
 * Hand-rolled rather than taken from a package because the algorithm is fifteen
 * lines and fixed since 1972, whereas a dependency in the hot path of every
 * phone call is a supply-chain surface and a version to keep current.
 */
const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32635;

/** One linear16 sample to one μ-law byte. */
export function linearToMulawSample(sample: number): number {
  let magnitude = sample;
  const sign = magnitude < 0 ? 0x80 : 0;
  if (sign !== 0) magnitude = -magnitude;
  if (magnitude > MULAW_CLIP) magnitude = MULAW_CLIP;
  magnitude += MULAW_BIAS;

  // The exponent is the position of the highest set bit above the bias, which
  // is what makes μ-law logarithmic.
  let exponent = 7;
  for (let mask = 0x4000; (magnitude & mask) === 0 && exponent > 0; mask >>= 1) {
    exponent -= 1;
  }
  const mantissa = (magnitude >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

/** One μ-law byte back to a linear16 sample. */
export function mulawToLinearSample(byte: number): number {
  const inverted = ~byte & 0xff;
  const sign = inverted & 0x80;
  const exponent = (inverted >> 4) & 0x07;
  const mantissa = inverted & 0x0f;
  let sample = ((mantissa << 3) + MULAW_BIAS) << exponent;
  sample -= MULAW_BIAS;
  return sign !== 0 ? -sample : sample;
}

/** A μ-law buffer to little-endian linear16, for a provider that only takes PCM. */
export function mulawToLinear16(mulaw: Uint8Array): Uint8Array {
  const output = new Uint8Array(mulaw.length * 2);
  const view = new DataView(output.buffer);
  for (let index = 0; index < mulaw.length; index += 1) {
    // SAFETY: index is bounded by `mulaw.length`, so the read is in range.
    // `noUncheckedIndexedAccess` cannot see that, and `?? 0` would silently
    // insert a sample rather than fail loudly on a real bug.
    view.setInt16(index * 2, mulawToLinearSample(mulaw[index] as number), true);
  }
  return output;
}

/** Little-endian linear16 to μ-law, for a provider that cannot emit μ-law. */
export function linear16ToMulaw(linear: Uint8Array): Uint8Array {
  const sampleCount = Math.floor(linear.length / 2);
  const view = new DataView(linear.buffer, linear.byteOffset, linear.byteLength);
  const output = new Uint8Array(sampleCount);
  for (let index = 0; index < sampleCount; index += 1) {
    output[index] = linearToMulawSample(view.getInt16(index * 2, true));
  }
  return output;
}

/**
 * Resamples little-endian linear16 by nearest-neighbour.
 *
 * Nearest-neighbour rather than a windowed filter, deliberately. This runs on
 * every audio frame of every concurrent call, the source is already 8kHz
 * band-limited telephony audio, and the aliasing a proper filter would remove is
 * above the band a phone reproduces anyway. If speech quality ever measurably
 * suffers, the fix is to ask the provider for the right rate rather than to
 * build a better resampler here.
 */
export function resampleLinear16(linear: Uint8Array, fromRate: number, toRate: number): Uint8Array {
  if (fromRate === toRate) return linear;

  const inputSamples = Math.floor(linear.length / 2);
  const outputSamples = Math.max(1, Math.round((inputSamples * toRate) / fromRate));
  const input = new DataView(linear.buffer, linear.byteOffset, linear.byteLength);
  const output = new Uint8Array(outputSamples * 2);
  const outputView = new DataView(output.buffer);

  for (let index = 0; index < outputSamples; index += 1) {
    const source = Math.min(inputSamples - 1, Math.round((index * fromRate) / toRate));
    outputView.setInt16(index * 2, input.getInt16(source * 2, true), true);
  }
  return output;
}

/**
 * Converts audio between two telephony formats.
 *
 * The one entry point adapters use, so no adapter reimplements the
 * transcode-then-resample ordering. Resampling happens in the linear domain
 * because μ-law is non-linear: interpolating between two μ-law bytes produces a
 * value that is not the μ-law encoding of anything.
 */
export function convertAudio(params: {
  readonly data: Uint8Array;
  readonly from: { readonly encoding: AudioEncoding; readonly sampleRate: number };
  readonly to: { readonly encoding: AudioEncoding; readonly sampleRate: number };
}): Uint8Array {
  const { data, from, to } = params;
  if (from.encoding === to.encoding && from.sampleRate === to.sampleRate) return data;

  const linear = from.encoding === "mulaw" ? mulawToLinear16(data) : data;
  const resampled = resampleLinear16(linear, from.sampleRate, to.sampleRate);
  return to.encoding === "mulaw" ? linear16ToMulaw(resampled) : resampled;
}

// ------------------------------------------------------- sample-safe chunking

/**
 * Holds a trailing odd byte between reads.
 *
 * A stream can split a 16-bit sample across two chunks. Transcoding a buffer with an
 * odd length silently drops that half-sample and shifts every subsequent sample by one
 * byte, which turns the rest of the utterance into noise that still plays. So the odd
 * byte is carried forward to join its other half.
 */
export type SampleBuffer = { leftover: Uint8Array };

export function createSampleBuffer(): SampleBuffer {
  return { leftover: new Uint8Array(0) };
}

/**
 * Joins a read with any held byte and returns only whole samples.
 *
 * The remainder is retained for the next call.
 */
export function takeWholeSamples(buffer: SampleBuffer, chunk: Uint8Array): Uint8Array {
  const joined =
    buffer.leftover.length === 0
      ? chunk
      : (() => {
          const merged = new Uint8Array(buffer.leftover.length + chunk.length);
          merged.set(buffer.leftover, 0);
          merged.set(chunk, buffer.leftover.length);
          return merged;
        })();

  const wholeBytes = joined.length - (joined.length % 2);
  buffer.leftover = joined.subarray(wholeBytes);
  return joined.subarray(0, wholeBytes);
}

type Format = { readonly encoding: AudioEncoding; readonly sampleRate: number };

/**
 * Converts one audio stream chunk by chunk, keeping linear16 to whole samples even
 * when no conversion is needed, since the telephony leg expects whole samples too.
 * One per stream: a held byte must not leak into another stream's audio.
 */
export function createStreamConverter(from: Format, to: Format): (chunk: Uint8Array) => Uint8Array {
  const samples = createSampleBuffer();
  return (chunk) => {
    const data = from.encoding === "linear16" ? takeWholeSamples(samples, chunk) : chunk;
    // `resampleLinear16` cannot resample nothing.
    return data.length === 0 ? data : convertAudio({ data, from, to });
  };
}
