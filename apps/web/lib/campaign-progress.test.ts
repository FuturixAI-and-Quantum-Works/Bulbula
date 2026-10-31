import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CampaignProgress } from "@voxai/core";
import { calledCount, withLiveCalls } from "./campaign-progress";

const progress: CampaignProgress = {
  total: 100,
  pending: 60,
  dialing: 5,
  done: 25,
  failed: 8,
  skipped: 2,
  connectRate: 0.7,
};

describe("withLiveCalls", () => {
  it("keeps every dialing contact that has a live call", () => {
    assert.deepEqual(withLiveCalls(progress, 5), progress);
    assert.deepEqual(withLiveCalls(progress, 9), progress);
  });

  it("returns a contact whose call is not live to pending, so the total still adds up", () => {
    const shown = withLiveCalls(progress, 2);
    assert.equal(shown.dialing, 2);
    assert.equal(shown.pending, 63);
    assert.equal(
      shown.pending + shown.dialing + shown.done + shown.failed + shown.skipped,
      progress.total,
    );
  });

  it("shows nobody on the line when no call is live, and does not count them as called", () => {
    const shown = withLiveCalls(progress, 0);
    assert.equal(shown.dialing, 0);
    assert.equal(calledCount(shown), calledCount(progress) - 5);
  });
});
