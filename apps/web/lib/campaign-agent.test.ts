import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { campaignAgentRefusal } from "./campaign-agent";

describe("campaignAgentRefusal", () => {
  it("refuses an agent that is not in the workspace", () => {
    assert.equal(campaignAgentRefusal(undefined), "missing");
  });

  it("refuses an agent that has never been saved", () => {
    assert.equal(campaignAgentRefusal({ currentVersion: null, archivedAt: null }), "draft");
  });

  it("refuses an archived agent that still has a live version", () => {
    assert.equal(campaignAgentRefusal({ currentVersion: 3, archivedAt: new Date() }), "archived");
  });

  it("reports an archived agent as archived rather than as a draft", () => {
    assert.equal(
      campaignAgentRefusal({ currentVersion: null, archivedAt: new Date() }),
      "archived",
    );
  });

  it("accepts a saved, unarchived agent", () => {
    assert.equal(campaignAgentRefusal({ currentVersion: 1, archivedAt: null }), null);
  });
});
