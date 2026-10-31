import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callGuardrailsSchema } from "@voxai/core";
import { describeCampaignSchedule } from "./campaign-schedule";

const guardrails = callGuardrailsSchema.parse({});
const base = {
  createdAt: new Date("2026-10-28T08:41:00Z"),
  updatedAt: new Date("2026-10-30T12:12:00Z"),
  startedAt: new Date("2026-10-29T03:32:00Z"),
  completedAt: null,
  scheduledAt: null,
  guardrails,
  timezone: "Asia/Kolkata",
} as const;

describe("describeCampaignSchedule", () => {
  it("says when a running campaign started and the hours it dials in", () => {
    const schedule = describeCampaignSchedule({ ...base, status: "running" });
    assert.equal(schedule.primary, "Started 29 Oct, 09:02");
    assert.match(schedule.secondary, /^Calls \d\d:00 to \d\d:00, local to each contact$/);
  });

  it("tells a paused campaign's owner the progress is kept", () => {
    const schedule = describeCampaignSchedule({ ...base, status: "paused" });
    assert.equal(schedule.primary, "Paused 30 Oct, 17:42");
    assert.equal(schedule.secondary, "Progress is kept. Resume to carry on.");
  });

  it("reports how long a finished campaign ran", () => {
    const schedule = describeCampaignSchedule({
      ...base,
      status: "completed",
      completedAt: new Date("2026-11-04T15:21:00Z"),
    });
    assert.equal(schedule.primary, "Ended 04 Nov, 20:51");
    assert.equal(schedule.secondary, "Ran for 6 days");
  });

  it("falls back to hours for a campaign that finished within a day", () => {
    const schedule = describeCampaignSchedule({
      ...base,
      status: "completed",
      completedAt: new Date("2026-10-29T06:32:00Z"),
    });
    assert.equal(schedule.secondary, "Ran for 3 hours");
  });

  it("says the rest of a stopped campaign will not be called", () => {
    const schedule = describeCampaignSchedule({
      ...base,
      status: "aborted",
      completedAt: new Date("2026-10-12T05:50:00Z"),
    });
    assert.equal(schedule.primary, "Stopped 12 Oct, 11:20");
    assert.equal(schedule.secondary, "The rest will not be called");
  });

  it("gives a draft no start and the day it was made", () => {
    const schedule = describeCampaignSchedule({ ...base, status: "draft", startedAt: null });
    assert.equal(schedule.primary, "Not started");
    assert.equal(schedule.secondary, "Created 28 Oct, 14:11");
  });

  it("names an agent with no saved version rather than inventing hours", () => {
    const schedule = describeCampaignSchedule({
      ...base,
      status: "running",
      guardrails: undefined,
    });
    assert.equal(schedule.secondary, "The agent has no saved version yet");
  });
});
