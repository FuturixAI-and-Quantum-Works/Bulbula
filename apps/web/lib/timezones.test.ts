import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalTimezone, timezoneOptions } from "./timezones";

describe("canonicalTimezone", () => {
  it("renames the legacy spellings an older ICU build reports", () => {
    assert.equal(canonicalTimezone("Asia/Calcutta"), "Asia/Kolkata");
    assert.equal(canonicalTimezone("Europe/Kiev"), "Europe/Kyiv");
    assert.equal(canonicalTimezone("Asia/Saigon"), "Asia/Ho_Chi_Minh");
  });

  it("leaves a canonical or unlisted zone alone", () => {
    assert.equal(canonicalTimezone("Asia/Kolkata"), "Asia/Kolkata");
    assert.equal(canonicalTimezone("America/New_York"), "America/New_York");
    assert.equal(canonicalTimezone("UTC"), "UTC");
  });
});

describe("timezoneOptions", () => {
  it("offers UTC first and never lists a legacy spelling", () => {
    const options = timezoneOptions();
    assert.equal(options[0], "UTC");
    assert.ok(options.includes("Asia/Kolkata"));
    assert.ok(!options.includes("Asia/Calcutta"));
    assert.ok(!options.includes("Europe/Kiev"));
  });

  it("lists each zone once", () => {
    const options = timezoneOptions();
    assert.equal(new Set(options).size, options.length);
  });

  it("includes the caller's stored zone under its canonical name", () => {
    assert.ok(timezoneOptions("Asia/Calcutta").includes("Asia/Kolkata"));
  });
});
