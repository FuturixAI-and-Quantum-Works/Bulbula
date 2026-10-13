import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  base64ToBytes,
  bytesToBase64,
  Downsampler,
  floatToInt16,
  Framer,
  int16BytesToFloat,
  int16ToBytes,
  rmsLevel,
} from "./pcm";

function sine(length: number, cycles: number): Float32Array {
  return Float32Array.from({ length }, (_, index) =>
    Math.sin((2 * Math.PI * cycles * index) / length),
  );
}

describe("Downsampler", () => {
  it("averages each group instead of dropping samples", () => {
    const output = new Downsampler(48000).push(Float32Array.from([1, 0, 0, 0, 0, 1]));
    assert.equal(output.length, 2);
    output.forEach((value) => assert.ok(Math.abs(value - 1 / 3) < 1e-6));
  });

  it("produces the same samples whether the input arrives whole or in blocks", () => {
    const input = sine(4410, 40);
    const whole = new Downsampler(44100).push(input);

    const sampler = new Downsampler(44100);
    const pieces: number[] = [];
    for (let offset = 0; offset < input.length; offset += 128) {
      pieces.push(...sampler.push(input.subarray(offset, offset + 128)));
    }

    assert.equal(pieces.length, whole.length);
    pieces.forEach((value, index) => assert.ok(Math.abs(value - (whole[index] ?? 0)) < 1e-6));
  });

  it("yields about one output sample per 3 input samples at 48kHz", () => {
    assert.equal(new Downsampler(48000).push(new Float32Array(4800)).length, 1600);
  });

  it("keeps a constant signal constant at a fractional ratio", () => {
    const output = new Downsampler(44100).push(new Float32Array(1000).fill(0.5));
    assert.ok(output.length > 300);
    for (const value of output) {
      assert.ok(Math.abs(value - 0.5) < 1e-6);
    }
  });
});

describe("Framer", () => {
  it("emits full frames and holds the remainder", () => {
    const framer = new Framer(4);
    assert.deepEqual(framer.push(Int16Array.from([1, 2, 3])), []);
    const frames = framer.push(Int16Array.from([4, 5, 6, 7, 8, 9]));
    assert.deepEqual(
      frames.map((frame) => Array.from(frame)),
      [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
      ],
    );
    assert.deepEqual(
      framer.push(Int16Array.from([10, 11, 12])).map((frame) => Array.from(frame)),
      [[9, 10, 11, 12]],
    );
  });
});

describe("float and int16 conversion", () => {
  it("clamps out-of-range samples instead of wrapping", () => {
    assert.deepEqual(
      Array.from(floatToInt16(Float32Array.from([2, -2, 1, -1, 0]))),
      [32767, -32768, 32767, -32768, 0],
    );
  });

  it("round-trips through little-endian bytes", () => {
    const original = Int16Array.from([0, 1, -1, 12345, -12345, 32767, -32768]);
    const bytes = int16ToBytes(original);
    assert.deepEqual(Array.from(bytes.subarray(0, 4)), [0, 0, 1, 0]);
    const floats = int16BytesToFloat(bytes);
    assert.deepEqual(Array.from(floatToInt16(floats)), Array.from(original));
  });

  it("reads the low byte first", () => {
    const [sample] = int16BytesToFloat(Uint8Array.from([0x00, 0x40]));
    assert.ok(Math.abs((sample ?? 0) - 16384 / 32767) < 1e-6);
  });

  it("ignores a trailing odd byte", () => {
    assert.equal(int16BytesToFloat(Uint8Array.from([0, 0, 7])).length, 1);
  });
});

describe("base64", () => {
  it("round-trips bytes, including a payload larger than one chunk", () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, index) => index % 256);
    assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
  });

  it("returns undefined for text that is not base64", () => {
    assert.equal(base64ToBytes("not base64!!"), undefined);
  });
});

describe("rmsLevel", () => {
  it("is 0 for silence and for no samples", () => {
    assert.equal(rmsLevel(new Float32Array(100)), 0);
    assert.equal(rmsLevel(new Float32Array(0)), 0);
  });

  it("is capped at 1 for a loud signal", () => {
    assert.equal(rmsLevel(new Float32Array(100).fill(1)), 1);
  });

  it("rises with amplitude", () => {
    assert.ok(rmsLevel(sine(480, 5).map((value) => value * 0.1)) < rmsLevel(sine(480, 5)));
  });
});
