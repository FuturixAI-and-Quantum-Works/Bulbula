import type { AudioProfile } from "@voxai/core";
import { convertAudio, type AudioChunk } from "@voxai/providers";

/**
 * Transcodes a chunk if its format differs from the target.
 *
 * `convertAudio` returns the input untouched when the formats already match, so this is
 * free on the common path — Twilio streams μ-law and Deepgram is told to expect μ-law.
 */
export function toAudioProfile(chunk: AudioChunk, to: AudioProfile): AudioChunk {
  if (chunk.encoding === to.encoding && chunk.sampleRate === to.sampleRate) return chunk;
  return {
    data: convertAudio({
      data: chunk.data,
      from: { encoding: chunk.encoding, sampleRate: chunk.sampleRate },
      to,
    }),
    encoding: to.encoding,
    sampleRate: to.sampleRate,
    timestampMs: chunk.timestampMs,
  };
}
