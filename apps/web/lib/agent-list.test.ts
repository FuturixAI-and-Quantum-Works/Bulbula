import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterAgents, sortAgents, type AgentListItem } from "./agent-list";

function item(overrides: Partial<AgentListItem> & { name: string }): AgentListItem {
  return {
    id: overrides.name,
    description: null,
    version: 1,
    status: "live",
    blockers: [],
    phoneNumbers: [],
    rawPhoneNumbers: [],
    callCount: 0,
    callsLast7Days: 0,
    dailyCalls: [0, 0, 0, 0, 0, 0, 0],
    lastCall: null,
    updated: { label: "", title: "", atMs: 0 },
    ...overrides,
  };
}

const renewal = item({
  name: "Renewal outreach",
  description: "Calls customers before their plan ends",
  phoneNumbers: ["+14 155 550 142"],
  rawPhoneNumbers: ["+14155550142"],
  callsLast7Days: 5,
  lastCall: { label: "", title: "", atMs: 200 },
  updated: { label: "", title: "", atMs: 100 },
});
const support = item({
  name: "Support line",
  callsLast7Days: 9,
  lastCall: { label: "", title: "", atMs: 300 },
  updated: { label: "", title: "", atMs: 300 },
});
const draft = item({
  name: "Appointment reminder",
  version: null,
  status: "draft",
  blockers: [
    { id: "unsaved", message: "x", fixLabel: "y", href: "/" },
    { id: "number", message: "x", fixLabel: "y", href: "/" },
  ],
  updated: { label: "", title: "", atMs: 200 },
});
const all = [renewal, support, draft];
const names = (list: readonly AgentListItem[]) => list.map((entry) => entry.name);

describe("filterAgents", () => {
  it("returns everything for an empty or blank query", () => {
    assert.equal(filterAgents(all, "").length, 3);
    assert.equal(filterAgents(all, "   ").length, 3);
  });

  it("matches name and description, ignoring case", () => {
    assert.deepEqual(names(filterAgents(all, "SUPPORT")), ["Support line"]);
    assert.deepEqual(names(filterAgents(all, "plan ends")), ["Renewal outreach"]);
  });

  it("requires every word to match", () => {
    assert.deepEqual(names(filterAgents(all, "renewal 415")), ["Renewal outreach"]);
    assert.deepEqual(names(filterAgents(all, "renewal support")), []);
  });

  it("finds a number typed without spaces", () => {
    assert.deepEqual(names(filterAgents(all, "+14155550142")), ["Renewal outreach"]);
    assert.deepEqual(names(filterAgents(all, "5550142")), ["Renewal outreach"]);
  });
});

describe("sortAgents", () => {
  it("sorts by recent edit, newest first", () => {
    assert.deepEqual(names(sortAgents(all, "recent")), [
      "Support line",
      "Appointment reminder",
      "Renewal outreach",
    ]);
  });

  it("sorts by name", () => {
    assert.deepEqual(names(sortAgents(all, "name")), [
      "Appointment reminder",
      "Renewal outreach",
      "Support line",
    ]);
  });

  it("sorts by calls this week", () => {
    assert.deepEqual(names(sortAgents(all, "calls")), [
      "Support line",
      "Renewal outreach",
      "Appointment reminder",
    ]);
  });

  it("puts agents that never took a call last when sorting by latest call", () => {
    assert.deepEqual(names(sortAgents(all, "last-call")), [
      "Support line",
      "Renewal outreach",
      "Appointment reminder",
    ]);
  });

  it("puts the most blocked agent first when sorting by attention", () => {
    assert.equal(sortAgents(all, "attention")[0]?.name, "Appointment reminder");
  });

  it("does not mutate its input", () => {
    const before = names(all);
    sortAgents(all, "name");
    assert.deepEqual(names(all), before);
  });
});
