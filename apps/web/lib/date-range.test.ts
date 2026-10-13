import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rangeStart } from "./date-range";
import { formatPhoneNumber } from "./format";

describe("rangeStart", () => {
  it("starts today at local midnight east of UTC", () => {
    // 21:30 UTC on 14 Oct is 03:00 on 15 Oct in Kolkata (UTC+5:30).
    const now = new Date("2026-10-14T21:30:00Z");
    assert.equal(
      rangeStart("today", now, "Asia/Kolkata").toISOString(),
      "2026-10-14T18:30:00.000Z",
    );
  });

  it("starts today at local midnight west of UTC", () => {
    // 02:00 UTC on 14 Oct is still 13 Oct evening in New York (UTC-4 in October).
    const now = new Date("2026-10-14T02:00:00Z");
    assert.equal(
      rangeStart("today", now, "America/New_York").toISOString(),
      "2026-10-13T04:00:00.000Z",
    );
  });

  it("counts today as the first of seven days", () => {
    const now = new Date("2026-10-14T12:00:00Z");
    assert.equal(rangeStart("7d", now, "UTC").toISOString(), "2026-10-08T00:00:00.000Z");
    assert.equal(rangeStart("30d", now, "UTC").toISOString(), "2026-09-15T00:00:00.000Z");
  });

  it("lands on midnight across a daylight-saving change", () => {
    // New York left daylight time on 1 Nov 2026, so 30 days back from 2 Nov crosses it.
    const now = new Date("2026-11-02T15:00:00Z");
    assert.equal(
      rangeStart("30d", now, "America/New_York").toISOString(),
      "2026-10-04T04:00:00.000Z",
    );
  });
});

describe("formatPhoneNumber", () => {
  it("groups an Indian mobile number as 5 and 5", () => {
    assert.equal(formatPhoneNumber("+919845012345"), "+91 98450 12345");
  });

  it("groups a North American number as 3, 3 and 4", () => {
    assert.equal(formatPhoneNumber("+14155550142"), "+1 415 555 0142");
  });

  it("falls back to grouping from the right for other countries", () => {
    assert.equal(formatPhoneNumber("+447911123456"), "+447 911 123 456");
  });

  it("leaves an unparseable value as stored and treats blank as absent", () => {
    assert.equal(formatPhoneNumber("sip:alice@example.com"), "sip:alice@example.com");
    assert.equal(formatPhoneNumber("  "), null);
    assert.equal(formatPhoneNumber(null), null);
  });
});
