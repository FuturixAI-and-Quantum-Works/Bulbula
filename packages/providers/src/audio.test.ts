import assert from "node:assert/strict";
import { test } from "node:test";
import {
  base64ToBytes,
  bytesToBase64,
  cartesiaOutputFormat,
  convertAudio,
  deepgramEncoding,
  durationMsForBytes,
  elevenLabsOutputFormat,
  linear16ToMulaw,
  linearToMulawSample,
  mulawToLinear16,
  mulawToLinearSample,
  resampleLinear16,
} from "./audio";

/**
 * Tests for the audio format translation.
 *
 * This file guards the failure mode with no error path: passing μ-law to something
 * expecting linear16 produces audio that flows at the right rate and is completely
 * unintelligible, and nothing anywhere raises. A round-trip test is the only way to
 * catch it before a phone call does.
 */

/** Writes signed 16-bit samples as the little-endian bytes the wire carries. */
function pcm(...samples: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, index) => view.setInt16(index * 2, sample, true));
  return bytes;
}

/** Reads little-endian bytes back into samples. */
function samplesOf(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples: number[] = [];
  for (let index = 0; index < bytes.length / 2; index += 1) {
    samples.push(view.getInt16(index * 2, true));
  }
  return samples;
}

// ------------------------------------------------------------- mu-law codec

test("mulaw: silence round-trips to near silence", () => {
  // 0xff is μ-law's encoding of zero. A codec that got the bit inversion wrong
  // turns silence into full-scale noise, which is unmistakable on a call.
  assert.ok(Math.abs(mulawToLinearSample(0xff)) < 128);
});

test("mulaw: the round trip preserves sign and rough magnitude", () => {
  // μ-law is lossy by design, so this asserts the error stays inside the codec's
  // own quantisation step rather than expecting exact equality.
  for (const sample of [0, 100, -100, 1000, -1000, 8000, -8000, 30000, -30000]) {
    const round = mulawToLinearSample(linearToMulawSample(sample));
    assert.equal(Math.sign(round), Math.sign(sample), `sign lost for ${sample}`);
    // The step is proportional to magnitude, which is the point of a logarithmic
    // codec. 8% covers the largest step in the range.
    const tolerance = Math.max(256, Math.abs(sample) * 0.08);
    assert.ok(
      Math.abs(round - sample) <= tolerance,
      `${sample} round-tripped to ${round}, outside ${tolerance}`,
    );
  }
});

test("mulaw: values beyond the codec's range clip rather than wrap", () => {
  // Wrapping would turn a loud sample into a loud sample of the opposite sign,
  // which is heard as a click on every peak.
  const clipped = mulawToLinearSample(linearToMulawSample(32767));
  assert.ok(clipped > 30000, `expected near full scale, got ${clipped}`);
  assert.ok(clipped > 0);
});

test("mulaw: one byte per sample in, two bytes per sample out", () => {
  // The size relationship is what makes a mixed-up encoding audible as a
  // half-speed or double-speed stream.
  const mulaw = new Uint8Array([0xff, 0x00, 0x7f, 0x80]);
  assert.equal(mulawToLinear16(mulaw).length, 8);
  assert.equal(linear16ToMulaw(pcm(0, 1000, -1000, 8000)).length, 4);
});

test("mulaw: a buffer round-trips through both directions", () => {
  const original = pcm(0, 500, -500, 4000, -4000, 20000);
  const round = samplesOf(mulawToLinear16(linear16ToMulaw(original)));
  const originalSamples = samplesOf(original);

  assert.equal(round.length, originalSamples.length);
  originalSamples.forEach((sample, index) => {
    const tolerance = Math.max(256, Math.abs(sample) * 0.08);
    assert.ok(
      Math.abs((round[index] ?? 0) - sample) <= tolerance,
      `sample ${index}: ${sample} became ${round[index]}`,
    );
  });
});

test("mulaw: an odd-length linear buffer drops the partial sample, not a byte", () => {
  // A 16-bit sample split across two network reads must not shift every following
  // sample by one byte, which turns the rest of the stream into noise.
  const odd = new Uint8Array([0x00, 0x10, 0x00]);
  assert.equal(linear16ToMulaw(odd).length, 1);
});

// --------------------------------------------------------------- resampling

test("resample: the same rate is a no-op returning the same buffer", () => {
  const input = pcm(1, 2, 3);
  assert.equal(resampleLinear16(input, 8000, 8000), input);
});

test("resample: doubling the rate doubles the sample count", () => {
  const input = pcm(100, 200, 300, 400);
  assert.equal(samplesOf(resampleLinear16(input, 8000, 16000)).length, 8);
});

test("resample: thirding the rate keeps every third sample", () => {
  const input = pcm(0, 100, 200, 300, 400, 500);
  assert.equal(samplesOf(resampleLinear16(input, 24000, 8000)).length, 2);
});

test("resample: the first and last samples survive, so nothing is clipped", () => {
  // A resampler that reads past the end would produce a zero here, heard as a
  // click at the end of every chunk.
  const input = pcm(1000, 2000, 3000, 4000);
  const down = samplesOf(resampleLinear16(input, 24000, 8000));
  assert.equal(down[0], 1000);
  for (const sample of down) {
    assert.notEqual(sample, 0, "a resampled sample fell outside the source");
  }
});

test("resample: a single sample does not resample to nothing", () => {
  assert.ok(samplesOf(resampleLinear16(pcm(500), 24000, 8000)).length >= 1);
});

// ------------------------------------------------------- convertAudio matrix

test("convert: an identical format is passed through untouched", () => {
  const input = new Uint8Array([1, 2, 3]);
  assert.equal(
    convertAudio({
      data: input,
      from: { encoding: "mulaw", sampleRate: 8000 },
      to: { encoding: "mulaw", sampleRate: 8000 },
    }),
    input,
  );
});

test("convert: Twilio mu-law to Gemini's 16kHz PCM quadruples the byte count", () => {
  // One μ-law byte becomes two PCM bytes, and 8kHz to 16kHz doubles again.
  const mulaw = new Uint8Array(80);
  mulaw.fill(0xff);
  const pcm16k = convertAudio({
    data: mulaw,
    from: { encoding: "mulaw", sampleRate: 8000 },
    to: { encoding: "linear16", sampleRate: 16000 },
  });
  assert.equal(pcm16k.length, 320);
});

test("convert: OpenAI's 24kHz PCM to Twilio mu-law is a third of the samples, one byte each", () => {
  // 24kHz -> 8kHz is a third of the samples, and PCM -> mu-law halves the bytes
  // per sample. 300 bytes = 150 samples -> 50 samples -> 50 bytes.
  const pcm24k = new Uint8Array(300);
  const mulaw = convertAudio({
    data: pcm24k,
    from: { encoding: "linear16", sampleRate: 24000 },
    to: { encoding: "mulaw", sampleRate: 8000 },
  });
  assert.equal(mulaw.length, 50);
});

test("convert: resampling happens in the linear domain, not on mu-law bytes", () => {
  // Interpolating between two μ-law bytes yields a value that is not the μ-law
  // encoding of anything. This checks the output decodes to something close to the
  // constant tone that went in, which only holds if the resample was linear.
  const tone = linear16ToMulaw(pcm(...Array.from({ length: 40 }, () => 8000)));
  const converted = convertAudio({
    data: tone,
    from: { encoding: "mulaw", sampleRate: 8000 },
    to: { encoding: "mulaw", sampleRate: 16000 },
  });

  for (const byte of mulawToLinear16(converted).length > 0
    ? samplesOf(mulawToLinear16(converted))
    : []) {
    assert.ok(Math.abs(byte - 8000) < 800, `sample drifted to ${byte}`);
  }
});

test("convert: a browser call's 16kHz PCM to 8kHz stays linear16", () => {
  const converted = convertAudio({
    data: pcm(100, 200, 300, 400),
    from: { encoding: "linear16", sampleRate: 16000 },
    to: { encoding: "linear16", sampleRate: 8000 },
  });
  assert.equal(converted.length, 4);
});

// ------------------------------------------------------------------ base64

test("base64: bytes round-trip, including the high bytes mu-law produces", () => {
  // A naive implementation that goes through UTF-8 mangles anything above 0x7f,
  // and μ-law silence is 0xff — so this would corrupt every silent frame.
  const bytes = new Uint8Array([0x00, 0x7f, 0x80, 0xff, 0xfe, 0x01]);
  assert.deepEqual([...base64ToBytes(bytesToBase64(bytes))], [...bytes]);
});

test("base64: a buffer larger than one spread call round-trips", () => {
  // `String.fromCharCode(...bytes)` overflows the call stack on a full utterance,
  // which is why the encoder chunks.
  const bytes = new Uint8Array(200_000);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 256;
  assert.deepEqual([...base64ToBytes(bytesToBase64(bytes))], [...bytes]);
});

// ------------------------------------------------------------------ duration

test("duration: mu-law and linear16 of the same byte length differ by half", () => {
  // 8000 bytes of 8kHz μ-law is one second; the same bytes as linear16 is half.
  assert.equal(durationMsForBytes(8000, "mulaw", 8000), 1000);
  assert.equal(durationMsForBytes(8000, "linear16", 8000), 500);
});

// ----------------------------------------------------- provider format names

test("deepgramEncoding: uses Deepgram's own spelling for both formats", () => {
  assert.equal(deepgramEncoding("mulaw"), "mulaw");
  assert.equal(deepgramEncoding("linear16"), "linear16");
});

test("elevenLabsOutputFormat: mu-law is only offered at 8kHz", () => {
  assert.equal(elevenLabsOutputFormat("mulaw", 8000), "ulaw_8000");
  // A non-8k mu-law request is a caller bug; serving 8k beats failing the call.
  assert.equal(elevenLabsOutputFormat("mulaw", 16000), "ulaw_8000");
});

test("elevenLabsOutputFormat: PCM uses a rate ElevenLabs actually serves", () => {
  assert.equal(elevenLabsOutputFormat("linear16", 8000), "pcm_8000");
  assert.equal(elevenLabsOutputFormat("linear16", 16000), "pcm_16000");
  assert.equal(elevenLabsOutputFormat("linear16", 24000), "pcm_24000");
  // An unsupported rate falls back rather than sending a token the API rejects.
  assert.equal(elevenLabsOutputFormat("linear16", 11025), "pcm_16000");
});

test("cartesiaOutputFormat: raw container, since a WAV header clicks on a call", () => {
  assert.deepEqual(cartesiaOutputFormat("mulaw", 8000), {
    container: "raw",
    encoding: "pcm_mulaw",
    sample_rate: 8000,
  });
  assert.deepEqual(cartesiaOutputFormat("linear16", 8000), {
    container: "raw",
    encoding: "pcm_s16le",
    sample_rate: 8000,
  });
});
