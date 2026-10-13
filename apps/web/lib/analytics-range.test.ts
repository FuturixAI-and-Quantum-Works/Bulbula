import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callsHref } from "./analytics-links";
import { rangeDays, resolveRange } from "./analytics-range";

const NOW = new Date("2026-10-14T15:30:00Z");

describe("resolveRange", () => {
  it("defaults to the last 30 days, today included", () => {
    const range = resolveRange({}, NOW);
    assert.equal(range.preset, "30d");
    assert.equal(range.days, 30);
    assert.equal(range.fromDay, "2026-09-15");
    assert.equal(range.toDay, "2026-10-14");
    assert.equal(range.end.toISOString(), "2026-10-15T00:00:00.000Z");
    assert.equal(range.rejectedCustom, false);
  });

  it("places the comparison window immediately before the range, of the same length", () => {
    const range = resolveRange({ range: "7d" }, NOW);
    assert.equal(range.fromDay, "2026-10-08");
    assert.equal(range.previousStart.toISOString(), "2026-10-01T00:00:00.000Z");
  });

  it("reads a custom range from from and to, inclusive of both days", () => {
    const range = resolveRange({ from: "2026-09-01", to: "2026-09-10" }, NOW);
    assert.equal(range.preset, null);
    assert.equal(range.days, 10);
    assert.deepEqual(rangeDays(range).slice(0, 2), ["2026-09-01", "2026-09-02"]);
    assert.equal(rangeDays(range).at(-1), "2026-09-10");
  });

  it("treats a missing end as today", () => {
    const range = resolveRange({ from: "2026-10-10" }, NOW);
    assert.equal(range.toDay, "2026-10-14");
    assert.equal(range.days, 5);
  });

  it("clamps a future end to today", () => {
    const range = resolveRange({ from: "2026-10-12", to: "2027-01-01" }, NOW);
    assert.equal(range.toDay, "2026-10-14");
  });

  it("lets the preset win over a stale from and to", () => {
    const range = resolveRange({ range: "90d", from: "2026-01-01", to: "2026-01-02" }, NOW);
    assert.equal(range.preset, "90d");
    assert.equal(range.days, 90);
  });

  it("falls back to the default and says so for ranges it cannot use", () => {
    for (const params of [
      { from: "yesterday", to: "2026-10-01" },
      { from: "2026-02-31", to: "2026-03-05" },
      { from: "2026-10-10", to: "2026-10-01" },
      { from: "2024-01-01", to: "2026-10-01" },
      { from: "2026-10-20", to: "2026-10-25" },
    ]) {
      const range = resolveRange(params, NOW);
      assert.equal(range.preset, "30d", JSON.stringify(params));
      assert.equal(range.rejectedCustom, true, JSON.stringify(params));
    }
  });
});

describe("callsHref", () => {
  it("builds a URL the Calls page filters parse, one parameter per filter", () => {
    const href = callsHref({
      from: "2026-10-01",
      to: "2026-10-14",
      status: "no_answer",
      agentId: "7c6f1c2a-0000-4000-8000-000000000001",
      hangupReason: "silence_timeout",
    });
    const url = new URL(href, "http://localhost");
    assert.equal(url.pathname, "/calls");
    assert.equal(url.searchParams.get("from"), "2026-10-01");
    assert.equal(url.searchParams.get("to"), "2026-10-14");
    assert.equal(url.searchParams.get("status"), "no_answer");
    assert.equal(url.searchParams.get("hangupReason"), "silence_timeout");
    assert.equal(url.searchParams.has("direction"), false);
  });
});
