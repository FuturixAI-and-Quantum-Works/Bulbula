import assert from "node:assert/strict";
import { test } from "node:test";
import { previewOpeningLine } from "./call-preview";

test("fills the opening line with the details typed on the form", () => {
  assert.equal(
    previewOpeningLine("Hello {name}, this is a call about {topic}.", [
      { name: "name", value: "Ravi" },
      { name: "topic", value: "your renewal" },
    ]),
    "Hello Ravi, this is a call about your renewal.",
  );
});

test("a detail with no name or no value is left out, as it is when the call is placed", () => {
  assert.equal(
    previewOpeningLine("Hello {name}.", [
      { name: "name", value: "  " },
      { name: "", value: "Ravi" },
    ]),
    "Hello {name}.",
  );
});

test("names and values are trimmed", () => {
  assert.equal(
    previewOpeningLine("Hello {name}.", [{ name: " name ", value: " Ravi " }]),
    "Hello Ravi.",
  );
});
