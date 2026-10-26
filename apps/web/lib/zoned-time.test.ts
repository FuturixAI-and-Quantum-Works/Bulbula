import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { utcToZonedLocal, zonedLocalToUtc } from "./zoned-time";

describe("zonedLocalToUtc", () => {
  it("reads a wall-clock time in the workspace's zone, not the server's", () => {
    // 5pm in India is 11:30 UTC.
    assert.equal(
      zonedLocalToUtc("2026-10-27T17:00", "Asia/Kolkata")?.toISOString(),
      "2026-10-27T11:30:00.000Z",
    );
    assert.equal(
      zonedLocalToUtc("2026-10-27T17:00", "UTC")?.toISOString(),
      "2026-10-27T17:00:00.000Z",
    );
  });

  it("uses the offset in force on that day, either side of daylight saving", () => {
    // New York is UTC-4 in summer and UTC-5 in winter.
    assert.equal(
      zonedLocalToUtc("2026-07-01T09:00", "America/New_York")?.toISOString(),
      "2026-07-01T13:00:00.000Z",
    );
    assert.equal(
      zonedLocalToUtc("2026-12-01T09:00", "America/New_York")?.toISOString(),
      "2026-12-01T14:00:00.000Z",
    );
  });

  it("refuses malformed input and an unknown zone", () => {
    assert.equal(zonedLocalToUtc("tomorrow at 5", "Asia/Kolkata"), null);
    assert.equal(zonedLocalToUtc("2026-10-27T17:00", "Mars/Olympus"), null);
  });
});

describe("utcToZonedLocal", () => {
  it("round-trips with zonedLocalToUtc", () => {
    const instant = zonedLocalToUtc("2026-10-27T17:00", "Asia/Kolkata");
    assert.ok(instant);
    assert.equal(utcToZonedLocal(instant, "Asia/Kolkata"), "2026-10-27T17:00");
  });
});
