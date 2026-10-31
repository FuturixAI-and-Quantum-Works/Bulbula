import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatCompactCount,
  formatUsageDates,
  shareFraction,
  shareOf,
  wholeMinutes,
} from "./usage-format";

describe("formatUsageDates", () => {
  it("says the year once when both days share it", () => {
    assert.equal(formatUsageDates("2026-10-01", "2026-10-31"), "1 Oct to 31 Oct 2026");
  });

  it("says the year on each day when the window crosses a new year", () => {
    assert.equal(formatUsageDates("2025-12-20", "2026-01-18"), "20 Dec 2025 to 18 Jan 2026");
  });
});

describe("wholeMinutes", () => {
  it("rounds to the nearest minute", () => {
    assert.equal(wholeMinutes(89), 1);
    assert.equal(wholeMinutes(91), 2);
  });

  it("never goes below zero", () => {
    assert.equal(wholeMinutes(-30), 0);
  });
});

describe("formatCompactCount", () => {
  it("leaves a small count as plain digits", () => {
    assert.equal(formatCompactCount(980), "980");
  });

  it("shows thousands with one decimal, dropping a trailing zero", () => {
    assert.equal(formatCompactCount(412_400), "412 k");
    assert.equal(formatCompactCount(12_000), "12 k");
    assert.equal(formatCompactCount(12_600), "12.6 k");
  });

  it("shows millions with two decimals under ten million and one above", () => {
    assert.equal(formatCompactCount(1_420_000), "1.42 M");
    assert.equal(formatCompactCount(11_640_203), "11.6 M");
  });
});

describe("shares", () => {
  it("is zero with no total rather than not-a-number", () => {
    assert.equal(shareOf(5, 0), 0);
    assert.equal(shareFraction(5, 0), 0);
  });

  it("rounds a share to a whole percentage and clamps a fraction to the track", () => {
    assert.equal(shareOf(1, 3), 33);
    assert.equal(shareFraction(5, 4), 1);
  });
});
