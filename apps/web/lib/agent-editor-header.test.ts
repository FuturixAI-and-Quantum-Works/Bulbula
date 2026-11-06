import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChecklistItem } from "../components/agent-builder/checklist";
import {
  pickupLine,
  readinessBadge,
  saveState,
} from "../components/agent-builder/editor-header-state";

/** What the editor's header says in each situation. */

const blocker: ChecklistItem = {
  id: "voice",
  label: "Choose a voice",
  isDone: false,
  isRequired: true,
  card: "voice",
};

describe("readinessBadge", () => {
  it("calls an agent that was never saved a draft, whatever else is missing", () => {
    assert.deepEqual(readinessBadge(null, blocker), { tone: "neutral", label: "Draft" });
  });

  it("calls a saved agent with something missing not ready", () => {
    assert.deepEqual(readinessBadge(3, blocker), { tone: "warning", label: "Not ready" });
  });

  it("calls a saved, complete agent live", () => {
    assert.deepEqual(readinessBadge(3, undefined), { tone: "live", label: "Live" });
  });
});

describe("saveState", () => {
  it("puts a refused save before anything else", () => {
    assert.deepEqual(saveState({ liveVersion: 3, changeCount: 2, hasRefusal: true }), {
      tone: "danger",
      label: "Not saved",
    });
  });

  it("counts unsaved changes", () => {
    assert.equal(
      saveState({ liveVersion: 3, changeCount: 1, hasRefusal: false }).label,
      "1 unsaved change",
    );
    assert.equal(
      saveState({ liveVersion: 3, changeCount: 4, hasRefusal: false }).label,
      "4 unsaved changes",
    );
  });

  it("says a new agent is not saved yet, and a clean one is saved", () => {
    assert.equal(
      saveState({ liveVersion: null, changeCount: 0, hasRefusal: false }).label,
      "Not saved yet",
    );
    assert.deepEqual(saveState({ liveVersion: 3, changeCount: 0, hasRefusal: false }), {
      tone: "success",
      label: "All changes saved",
    });
  });
});

describe("pickupLine", () => {
  it("says where the agent answers", () => {
    assert.equal(pickupLine("+918047112233", "Twilio"), "Answers +918047112233 on Twilio");
  });

  it("says it places calls when it has no number", () => {
    assert.equal(pickupLine(null, "Twilio"), "Places calls on Twilio");
  });

  it("is absent when there is nothing to say", () => {
    assert.equal(pickupLine(null, null), null);
  });
});
