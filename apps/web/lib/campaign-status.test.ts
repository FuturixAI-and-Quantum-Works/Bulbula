import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { statusUpdate } from "./campaign-status";

const now = new Date("2026-10-14T09:00:00Z");

describe("statusUpdate", () => {
  it("records the start when a draft first runs", () => {
    assert.deepEqual(statusUpdate({ from: "draft", next: "running", now }), {
      status: "running",
      startedAt: now,
    });
  });

  it("keeps the original start when a paused campaign resumes", () => {
    assert.deepEqual(statusUpdate({ from: "paused", next: "running", now }), {
      status: "running",
    });
  });

  it("records the end when a campaign is stopped", () => {
    assert.deepEqual(statusUpdate({ from: "running", next: "aborted", now }), {
      status: "aborted",
      completedAt: now,
    });
  });

  it("writes no timestamp on a pause", () => {
    assert.deepEqual(statusUpdate({ from: "running", next: "paused", now }), {
      status: "paused",
    });
  });
});
