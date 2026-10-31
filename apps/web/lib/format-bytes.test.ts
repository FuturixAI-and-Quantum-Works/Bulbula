import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatBytes } from "./format-bytes";

describe("formatBytes", () => {
  it("prints small counts in bytes with no decimals", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(999), "999 B");
  });

  it("steps up by thousands", () => {
    assert.equal(formatBytes(1000), "1.0 KB");
    assert.equal(formatBytes(412_700), "413 KB");
    assert.equal(formatBytes(3_200_000), "3.2 MB");
    assert.equal(formatBytes(5_800_000_000), "5.8 GB");
  });

  it("treats a count that is not a positive number as empty", () => {
    assert.equal(formatBytes(-5), "0 B");
    assert.equal(formatBytes(Number.NaN), "0 B");
  });
});
