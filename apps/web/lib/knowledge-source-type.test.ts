import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sourceType } from "./knowledge-source-type";

describe("sourceType", () => {
  it("calls every page address a web page, whatever its path ends in", () => {
    assert.deepEqual(sourceType("url", "https://example.com/menu.csv"), {
      label: "Web page",
      glyph: "link",
    });
  });

  it("names a file by its extension, in any case", () => {
    assert.equal(sourceType("file", "opd-schedule-oct.CSV").label, "CSV");
    assert.equal(sourceType("file", "faq.md").label, "Markdown");
    assert.equal(sourceType("file", "closures.txt").label, "Text");
    assert.equal(sourceType("file", "locations.json").glyph, "code");
  });

  it("falls back to File for a name it does not know", () => {
    assert.equal(sourceType("file", "notes").label, "File");
    assert.equal(sourceType("file", "report.pdf").label, "File");
    assert.equal(sourceType("file", "constructor").label, "File");
  });
});
