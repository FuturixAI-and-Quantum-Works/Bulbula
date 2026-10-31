import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { likePattern, parseSearchText } from "./like-pattern";

describe("likePattern", () => {
  it("matches the text anywhere", () => {
    assert.equal(likePattern("renewal"), "%renewal%");
  });

  it("escapes the wildcards and the escape character itself", () => {
    assert.equal(likePattern("100%"), "%100\\%%");
    assert.equal(likePattern("a_b"), "%a\\_b%");
    assert.equal(likePattern("a\\b"), "%a\\\\b%");
  });
});

describe("parseSearchText", () => {
  it("trims, and is empty when absent", () => {
    assert.equal(parseSearchText({ q: "  pune " }), "pune");
    assert.equal(parseSearchText({}), "");
  });

  it("takes the first of a repeated parameter", () => {
    assert.equal(parseSearchText({ q: ["a", "b"] }), "a");
  });

  it("caps a hand-edited address at 100 characters", () => {
    assert.equal(parseSearchText({ q: "x".repeat(300) }).length, 100);
  });
});
