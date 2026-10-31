import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupAgentsByKnowledgeBase } from "./knowledge-usage";

describe("groupAgentsByKnowledgeBase", () => {
  it("lists each agent under every base it names, keeping the order given", () => {
    const grouped = groupAgentsByKnowledgeBase([
      { id: "a1", name: "Clinic reception", knowledgeBaseIds: ["k1", "k2"] },
      { id: "a2", name: "Lead qualifier", knowledgeBaseIds: ["k2"] },
    ]);
    assert.deepEqual(grouped.get("k1"), [{ id: "a1", name: "Clinic reception" }]);
    assert.deepEqual(grouped.get("k2"), [
      { id: "a1", name: "Clinic reception" },
      { id: "a2", name: "Lead qualifier" },
    ]);
  });

  it("counts an agent once when its list repeats a base", () => {
    const grouped = groupAgentsByKnowledgeBase([
      { id: "a1", name: "Clinic reception", knowledgeBaseIds: ["k1", "k1"] },
    ]);
    assert.equal(grouped.get("k1")?.length, 1);
  });

  it("has no entry for a base no agent uses", () => {
    assert.equal(groupAgentsByKnowledgeBase([]).get("k1"), undefined);
  });
});
