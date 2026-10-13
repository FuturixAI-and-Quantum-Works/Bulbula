import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  describeChange,
  describePointChange,
  formatAxisTime,
  formatTotalTime,
  nextRollupTick,
} from "./analytics-format";

describe("describeChange", () => {
  it("never reads +4300% against a near-zero baseline", () => {
    // The shipped bug: 1 call before, 44 now.
    assert.deepEqual(describeChange(44, 1), { label: "×44", direction: "up" });
  });

  it("says New when there was nothing before", () => {
    assert.deepEqual(describeChange(12, 0), { label: "New", direction: "up" });
  });

  it("reports nothing when both periods are empty", () => {
    assert.equal(describeChange(0, 0), null);
  });

  it("uses a percentage below ten times, in both directions", () => {
    assert.deepEqual(describeChange(150, 100), { label: "+50%", direction: "up" });
    assert.deepEqual(describeChange(90, 100), { label: "-10%", direction: "down" });
    assert.deepEqual(describeChange(0, 8), { label: "-100%", direction: "down" });
  });

  it("switches to a multiplier exactly at ten times, not before", () => {
    assert.deepEqual(describeChange(99, 10), { label: "+890%", direction: "up" });
    assert.deepEqual(describeChange(100, 10), { label: "×10", direction: "up" });
  });

  it("caps a huge multiplier rather than printing a four digit one", () => {
    assert.deepEqual(describeChange(9999, 2), { label: "×100+", direction: "up" });
  });

  it("calls a sub-half-percent move no change", () => {
    assert.deepEqual(describeChange(1001, 1000), { label: "No change", direction: "flat" });
  });
});

describe("describePointChange", () => {
  it("words a rate change in points", () => {
    assert.deepEqual(describePointChange(0.69, 0.66), { label: "+3 pts", direction: "up" });
    assert.deepEqual(describePointChange(0.6, 0.73), { label: "-13 pts", direction: "down" });
  });

  it("has nothing to say when either period had no calls", () => {
    assert.equal(describePointChange(null, 0.5), null);
    assert.equal(describePointChange(0.5, null), null);
  });
});

describe("nextRollupTick", () => {
  it("is the next five-minute mark, strictly after now", () => {
    assert.equal(
      nextRollupTick(new Date("2026-10-14T15:32:10Z")).toISOString(),
      "2026-10-14T15:35:00.000Z",
    );
    assert.equal(
      nextRollupTick(new Date("2026-10-14T15:35:00Z")).toISOString(),
      "2026-10-14T15:40:00.000Z",
    );
    assert.equal(
      nextRollupTick(new Date("2026-10-14T23:58:00Z")).toISOString(),
      "2026-10-15T00:00:00.000Z",
    );
  });
});

describe("duration wording", () => {
  it("writes a month of talk time in units, not as a clock", () => {
    assert.equal(formatTotalTime(34 * 3600 + 57 * 60 + 37), "34h 57m");
    assert.equal(formatTotalTime(4 * 60 + 12), "4m 12s");
    assert.equal(formatTotalTime(45), "45s");
  });

  it("keeps axis labels short and never rounds up to sixty minutes", () => {
    assert.equal(formatAxisTime(0), "0");
    assert.equal(formatAxisTime(2 * 3600), "2h");
    assert.equal(formatAxisTime(2 * 3600 + 1800), "2h 30m");
    assert.equal(formatAxisTime(3599), "1h");
  });
});
