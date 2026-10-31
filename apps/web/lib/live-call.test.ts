import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isLiveCall, isUnfinishedCall, liveCallCutoff } from "./live-call";

const NOW = new Date("2026-10-14T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

describe("isLiveCall", () => {
  it("is live while ringing or connected and young enough", () => {
    assert.equal(isLiveCall({ status: "in_progress", createdAt: hoursAgo(1) }, NOW), true);
    assert.equal(isLiveCall({ status: "ringing", createdAt: hoursAgo(0) }, NOW), true);
  });

  it("is not live once it is older than the ceiling, whatever its row says", () => {
    assert.equal(isLiveCall({ status: "in_progress", createdAt: hoursAgo(7) }, NOW), false);
  });

  it("is still live exactly at the cutoff and not a millisecond before", () => {
    const cutoff = liveCallCutoff(NOW);
    assert.equal(isLiveCall({ status: "in_progress", createdAt: cutoff }, NOW), true);
    assert.equal(
      isLiveCall({ status: "in_progress", createdAt: new Date(cutoff.getTime() - 1) }, NOW),
      false,
    );
  });

  it("is not live once it has ended", () => {
    assert.equal(isLiveCall({ status: "completed", createdAt: hoursAgo(0) }, NOW), false);
  });
});

describe("isUnfinishedCall", () => {
  it("marks a call stranded in progress or ringing past the ceiling", () => {
    const stranded = new Date("2026-08-14T12:00:00Z");
    assert.equal(isUnfinishedCall({ status: "in_progress", createdAt: stranded }, NOW), true);
    assert.equal(isUnfinishedCall({ status: "ringing", createdAt: hoursAgo(7) }, NOW), true);
  });

  it("does not mark a call that is genuinely live", () => {
    assert.equal(isUnfinishedCall({ status: "in_progress", createdAt: hoursAgo(0.5) }, NOW), false);
  });

  it("leaves every finished or not-yet-started status alone, however old", () => {
    for (const status of ["completed", "failed", "busy", "queued", "initiated"] as const) {
      assert.equal(isUnfinishedCall({ status, createdAt: hoursAgo(24 * 60) }, NOW), false);
    }
  });
});
