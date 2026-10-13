import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callGuardrailsSchema } from "@voxai/core";
import { describeCampaignPlanSentence, formatRetryGap } from "./campaign-plan";

const guardrails = callGuardrailsSchema.parse({});

describe("describeCampaignPlanSentence", () => {
  it("states every setting the user chose", () => {
    const sentence = describeCampaignPlanSentence({
      contactCount: 1240,
      numberCount: 2,
      concurrency: 3,
      maxRetries: 2,
      retryGapsMinutes: [45, 240],
      guardrails,
    });

    assert.equal(
      sentence,
      "Calls 1,240 contacts from 2 numbers, 3 at a time, 2 retries at +45m and +4h, within 09:00-21:00 local",
    );
  });

  it("says so when there are no retries, no chosen numbers, and no window", () => {
    const sentence = describeCampaignPlanSentence({
      contactCount: 1,
      numberCount: 0,
      concurrency: 10,
      maxRetries: 0,
      retryGapsMinutes: [45],
      guardrails: { ...guardrails, enabled: false },
    });

    assert.equal(
      sentence,
      "Calls 1 contact from the provider's default number, 10 at a time, no retries, at any hour",
    );
  });

  it("only names as many retry gaps as there are retries", () => {
    const sentence = describeCampaignPlanSentence({
      contactCount: 5,
      numberCount: 1,
      concurrency: 1,
      maxRetries: 1,
      retryGapsMinutes: [45, 240],
      guardrails: undefined,
    });

    assert.match(sentence, /1 retry at \+45m,/);
  });
});

describe("formatRetryGap", () => {
  it("switches unit at the hour and the day", () => {
    assert.equal(formatRetryGap(45), "+45m");
    assert.equal(formatRetryGap(240), "+4h");
    assert.equal(formatRetryGap(2_880), "+2d");
  });
});
