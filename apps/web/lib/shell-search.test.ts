import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { containsPattern, phoneDigits } from "./shell-search";

describe("containsPattern", () => {
  it("wraps the term so it matches anywhere", () => {
    assert.equal(containsPattern("support"), "%support%");
  });

  it("escapes LIKE wildcards so they match literally", () => {
    assert.equal(containsPattern("100%_done"), "%100\\%\\_done%");
    assert.equal(containsPattern("a\\b"), "%a\\\\b%");
  });
});

describe("phoneDigits", () => {
  it("extracts digits from a formatted number", () => {
    assert.equal(phoneDigits("+1 (415) 555"), "1415555");
  });

  it("ignores fewer than three digits, so a stray 1 does not match every number", () => {
    assert.equal(phoneDigits("1"), null);
    assert.equal(phoneDigits("agent 12"), null);
  });

  it("returns null for plain words", () => {
    assert.equal(phoneDigits("support"), null);
  });
});
