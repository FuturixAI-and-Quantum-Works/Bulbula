import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pickCopyName } from "./agent-copy-name";

const now = 1_760_000_000_000;

describe("pickCopyName", () => {
  it("uses the plain copy name when it is free", () => {
    assert.equal(pickCopyName("Support", new Set(["Support"]), now), "Support (copy)");
  });

  it("numbers the copy when the plain copy name is taken", () => {
    assert.equal(
      pickCopyName("Support", new Set(["Support", "Support (copy)"]), now),
      "Support (copy 2)",
    );
  });

  it("falls back to a timestamp once the first 25 are taken", () => {
    const taken = new Set(["Support (copy)"]);
    for (let attempt = 2; attempt <= 25; attempt += 1) taken.add(`Support (copy ${attempt})`);
    assert.equal(pickCopyName("Support", taken, now), `Support (copy ${now})`);
  });

  it("cuts a long name to 80 characters before the suffix", () => {
    const long = "a".repeat(120);
    assert.equal(pickCopyName(long, new Set(), now), `${"a".repeat(80)} (copy)`);
  });
});
