/**
 * The loudness of a sample over time, for drawing its waveform.
 *
 * Decoded in the browser from the same bytes that play, in an offline context so no live
 * `AudioContext` is spent. A provider's sample clip can sit on a host that refuses a
 * cross-origin read, and then there is nothing to draw: the result is `null`, and the
 * caller draws a stand-in. That is the only failure, and it costs the picture and not the
 * sound.
 */

const PEAK_COUNT = 96;
const QUIET_FLOOR = 0.06;

/** Each bucket's loudest sample, scaled so the loudest bucket of all reaches the top. */
function bucketPeaks(samples: Float32Array): readonly number[] {
  const perBucket = Math.max(Math.floor(samples.length / PEAK_COUNT), 1);
  const raw = Array.from({ length: PEAK_COUNT }, (_, bucket) => {
    let loudest = 0;
    for (let index = bucket * perBucket; index < (bucket + 1) * perBucket; index += 1) {
      loudest = Math.max(loudest, Math.abs(samples[index] ?? 0));
    }
    return loudest;
  });
  const top = Math.max(...raw, Number.EPSILON);
  return raw.map((peak) => Math.max(peak / top, QUIET_FLOOR));
}

export async function decodePeaks(src: string): Promise<readonly number[] | null> {
  try {
    const response = await fetch(src);
    const bytes = await response.arrayBuffer();
    const context = new OfflineAudioContext(1, 1, 44100);
    const decoded = await context.decodeAudioData(bytes);
    return bucketPeaks(decoded.getChannelData(0));
  } catch {
    return null;
  }
}

/**
 * A stand-in waveform for a voice whose sample has not played yet, or cannot be decoded.
 * Drawn from the voice's id, so the same voice always shows the same picture.
 */
export function placeholderPeaks(seed: string): readonly number[] {
  let state = 0;
  for (const character of seed) state = (state * 31 + (character.codePointAt(0) ?? 0)) % 9973;
  return Array.from({ length: PEAK_COUNT }, (_, index) => {
    state = (state * 75 + 74) % 65537;
    const envelope = Math.sin((index / PEAK_COUNT) * Math.PI * 2.5) * 0.25 + 0.55;
    return Math.min(Math.max(envelope * (0.45 + (state % 100) / 180), QUIET_FLOOR), 1);
  });
}
