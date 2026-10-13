import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyRollup } from "./analytics";

describe("classifyRollup", () => {
  it("calls a workspace that never took a call empty", () => {
    assert.equal(
      classifyRollup({ hasAnyCall: false, liveCalls: 0, rolledUpCalls: 0 }),
      "workspace-empty",
    );
  });

  it("calls a quiet range empty when the workspace has history", () => {
    assert.equal(
      classifyRollup({ hasAnyCall: true, liveCalls: 0, rolledUpCalls: 0 }),
      "range-empty",
    );
  });

  it("says unprocessed, not empty, when calls exist and the rollup has counted none", () => {
    assert.equal(
      classifyRollup({ hasAnyCall: true, liveCalls: 21, rolledUpCalls: 0 }),
      "unprocessed",
    );
  });

  it("is ready once the rollup has counted any call, even while it is a few behind", () => {
    assert.equal(
      classifyRollup({ hasAnyCall: true, liveCalls: 30, rolledUpCalls: 27 }),
      "ready",
    );
  });
});
