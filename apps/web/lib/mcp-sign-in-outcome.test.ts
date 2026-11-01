import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appConnectedNote } from "./mcp-sign-in-outcome";

/** What the person is told after connecting an app, in each case the count can take. */

describe("the note after connecting an app", () => {
  it("says only where to go when the tool count is unknown", () => {
    assert.equal(appConnectedNote(null), "Turn it on for an agent under Tools and apps.");
  });

  it("uses the singular for one tool", () => {
    assert.equal(
      appConnectedNote(1),
      "It offers 1 tool. Turn it on for an agent under Tools and apps.",
    );
  });

  it("uses the plural for none and for many", () => {
    assert.match(appConnectedNote(0), /^It offers 0 tools\./);
    assert.match(appConnectedNote(12), /^It offers 12 tools\./);
  });
});
