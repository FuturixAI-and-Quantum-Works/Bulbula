import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentCallability, isBindableAgent } from "./agent-lifecycle";

describe("agentCallability", () => {
  it("reports an agent that is not there as missing", () => {
    assert.deepEqual(agentCallability(undefined), { status: "missing" });
  });

  it("reports a never-saved agent as a draft", () => {
    assert.deepEqual(agentCallability({ archivedAt: null, currentVersion: null }), {
      status: "draft",
    });
  });

  it("reports an archived agent with a live version pointer as archived", () => {
    // The state a save racing an archive used to leave behind.
    assert.deepEqual(agentCallability({ archivedAt: new Date(), currentVersion: 4 }), {
      status: "archived",
    });
  });

  it("reports an archived agent without a version as archived, not draft", () => {
    assert.deepEqual(agentCallability({ archivedAt: new Date(), currentVersion: null }), {
      status: "archived",
    });
  });

  it("reports a saved, live agent as callable on its current version", () => {
    assert.deepEqual(agentCallability({ archivedAt: null, currentVersion: 2 }), {
      status: "callable",
      version: 2,
    });
  });
});

describe("isBindableAgent", () => {
  it("refuses an agent that is not there", () => {
    assert.equal(isBindableAgent(undefined), false);
  });

  it("accepts a live agent", () => {
    assert.equal(isBindableAgent({ archivedAt: null }), true);
  });

  it("refuses an archived agent", () => {
    assert.equal(isBindableAgent({ archivedAt: new Date() }), false);
  });
});
