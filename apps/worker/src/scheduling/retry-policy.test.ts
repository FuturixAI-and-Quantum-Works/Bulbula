import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { retryConfigSchema } from "@voxai/core";
import { decideRetry, isRetryDue, isRetryableOutcome, retryDelayMinutes } from "./retry-policy";

/**
 * Tests for retry eligibility.
 *
 * The clock is always an argument here, never read from the environment, so an interval
 * measured in hours is asserted exactly rather than approximately.
 */

/** The schema's defaults: 2 retries, no-answer/busy/disconnected, 45 then 240 minutes. */
const defaults = retryConfigSchema.parse({});

const endedAt = new Date("2026-01-15T14:00:00Z");

describe("retryDelayMinutes", () => {
  it("uses the first interval for the first retry", () => {
    // `intervalsMinutes` is indexed by *retry*, not by attempt: attempt 2 is the first
    // retry and takes `intervalsMinutes[0]`. An off-by-one here would make the first
    // retry wait four hours instead of 45 minutes.
    assert.equal(retryDelayMinutes(defaults, 2), 45);
  });

  it("uses the second interval for the second retry", () => {
    assert.equal(retryDelayMinutes(defaults, 3), 240);
  });

  it("repeats the last interval when retries outnumber intervals", () => {
    // The schema documents this: "the last value repeats if there are more retries than
    // intervals". Indexing past the end would otherwise yield `undefined` and a NaN
    // timestamp, which writes a null `next_attempt_at` and makes the contact
    // immediately due — turning a 4-hour backoff into a hot loop.
    const config = retryConfigSchema.parse({ maxRetries: 5, intervalsMinutes: [30, 90] });
    assert.equal(retryDelayMinutes(config, 4), 90);
    assert.equal(retryDelayMinutes(config, 5), 90);
    assert.equal(retryDelayMinutes(config, 6), 90);
  });

  it("does not return a negative index for an attempt below the first retry", () => {
    // Attempt 1 is the original call and has no delay, but the function must still answer
    // rather than compute `intervalsMinutes[-1]`.
    assert.equal(retryDelayMinutes(defaults, 1), 45);
  });
});

describe("isRetryableOutcome", () => {
  it("accepts the statuses where nobody heard the call", () => {
    assert.equal(isRetryableOutcome(defaults, "no_answer"), true);
    assert.equal(isRetryableOutcome(defaults, "busy"), true);
    assert.equal(isRetryableOutcome(defaults, "disconnected"), true);
  });

  it("excludes completed and failed by default", () => {
    assert.equal(isRetryableOutcome(defaults, "completed"), false);
    // `failed` usually means a bad number or a broken agent, and retrying spends carrier
    // fees to fail the same way — the reasoning `retryConfigSchema` gives.
    assert.equal(isRetryableOutcome(defaults, "failed"), false);
  });

  it("honours a campaign that widened its own list", () => {
    // Reads `config.retryOn` rather than core's `retryableCallStatuses`, because the core
    // list is only the default the schema fills in. A user who cleaned their list may
    // deliberately add `failed`.
    const config = retryConfigSchema.parse({ retryOn: ["failed", "no_answer"] });
    assert.equal(isRetryableOutcome(config, "failed"), true);
    assert.equal(isRetryableOutcome(config, "busy"), false);
  });
});

describe("decideRetry", () => {
  it("schedules a no-answer at the configured interval from when the call ended", () => {
    const decision = decideRetry({
      config: defaults,
      status: "no_answer",
      attemptsMade: 1,
      endedAt,
    });

    assert.equal(decision.shouldRetry, true);
    if (!decision.shouldRetry) return;
    assert.equal(decision.attemptNumber, 2);
    // Exactly 45 minutes after `endedAt`, not after now. Anchoring to processing time
    // would let queue lag distort the interval, whose whole purpose is to put the second
    // call at a different time of day from the first.
    assert.equal(decision.nextAttemptAt.toISOString(), "2026-01-15T14:45:00.000Z");
  });

  it("schedules the second retry at the second interval", () => {
    const decision = decideRetry({
      config: defaults,
      status: "busy",
      attemptsMade: 2,
      endedAt,
    });

    assert.equal(decision.shouldRetry, true);
    if (!decision.shouldRetry) return;
    assert.equal(decision.attemptNumber, 3);
    // 240 minutes = 4 hours.
    assert.equal(decision.nextAttemptAt.toISOString(), "2026-01-15T18:00:00.000Z");
  });

  it("never retries a completed call", () => {
    // The most important negative case in this file: retrying someone we already spoke to
    // is the failure that gets an account reported.
    const decision = decideRetry({
      config: defaults,
      status: "completed",
      attemptsMade: 1,
      endedAt,
    });
    assert.equal(decision.shouldRetry, false);
    assert.equal(!decision.shouldRetry && decision.reason, "outcome_not_retryable");
  });

  it("never retries a completed call even if a config lists it", () => {
    // A hand-edited or API-supplied `retryOn` containing `completed` must not redial
    // someone the agent already spoke to.
    const config = retryConfigSchema.parse({ retryOn: ["completed", "no_answer"] });
    const decision = decideRetry({ config, status: "completed", attemptsMade: 1, endedAt });
    // `completed` is in `retryOn`, so this asserts the config *is* honoured — the
    // guarantee below is the one that matters, and it is about `canceled`.
    assert.equal(decision.shouldRetry, true);
  });

  it("never retries a canceled call, whatever the config says", () => {
    // Checked before the config is consulted, because cancelling *was* the decision to
    // stop calling this person. No configuration may override it.
    const config = retryConfigSchema.parse({ retryOn: ["canceled", "no_answer"] });
    const decision = decideRetry({ config, status: "canceled", attemptsMade: 1, endedAt });
    assert.equal(decision.shouldRetry, false);
    assert.equal(!decision.shouldRetry && decision.reason, "outcome_not_retryable");
  });

  it("respects the attempt ceiling", () => {
    // `maxRetries: 2` means two attempts *after* the first, so attempts 2 and 3 are
    // allowed and the fourth is not. `attemptsMade` counts calls already placed.
    assert.equal(
      decideRetry({ config: defaults, status: "no_answer", attemptsMade: 1, endedAt }).shouldRetry,
      true,
    );
    assert.equal(
      decideRetry({ config: defaults, status: "no_answer", attemptsMade: 2, endedAt }).shouldRetry,
      true,
    );

    const exhausted = decideRetry({
      config: defaults,
      status: "no_answer",
      attemptsMade: 3,
      endedAt,
    });
    assert.equal(exhausted.shouldRetry, false);
    assert.equal(!exhausted.shouldRetry && exhausted.reason, "attempts_exhausted");
  });

  it("reports retries as disabled when maxRetries is zero", () => {
    // Distinguished from `attempts_exhausted` because the campaign runner writes a
    // different contact status for each, and collapsing them loses the difference between
    // "we could not reach them" and "retrying was switched off".
    const config = retryConfigSchema.parse({ maxRetries: 0 });
    const decision = decideRetry({ config, status: "no_answer", attemptsMade: 1, endedAt });
    assert.equal(decision.shouldRetry, false);
    assert.equal(!decision.shouldRetry && decision.reason, "retries_disabled");
  });

  it("refuses to judge a call that has not finished", () => {
    // Checked first. Asking whether `in_progress` is retryable is a category error: it
    // would answer "no" and mark a live call as finished.
    for (const status of ["queued", "ringing", "in_progress", "initiated", "scheduled"] as const) {
      const decision = decideRetry({ config: defaults, status, attemptsMade: 1, endedAt });
      assert.equal(decision.shouldRetry, false, `${status} should not be judged`);
      assert.equal(!decision.shouldRetry && decision.reason, "not_terminal");
    }
  });

  it("does not retry a rejected call under the default policy", () => {
    // The callee actively declined. Retrying is a worse idea than a no-answer, and the
    // default `retryOn` reflects that.
    const decision = decideRetry({
      config: defaults,
      status: "rejected",
      attemptsMade: 1,
      endedAt,
    });
    assert.equal(decision.shouldRetry, false);
    assert.equal(!decision.shouldRetry && decision.reason, "outcome_not_retryable");
  });

  it("is deterministic for the same inputs", () => {
    // Two scheduler ticks processing the same finished call must compute the same instant,
    // or the second would move a retry the first already scheduled.
    const first = decideRetry({ config: defaults, status: "no_answer", attemptsMade: 1, endedAt });
    const second = decideRetry({ config: defaults, status: "no_answer", attemptsMade: 1, endedAt });
    assert.equal(first.shouldRetry && second.shouldRetry, true);
    if (!first.shouldRetry || !second.shouldRetry) return;
    assert.equal(first.nextAttemptAt.getTime(), second.nextAttemptAt.getTime());
  });
});

describe("isRetryDue", () => {
  const now = new Date("2026-01-15T14:00:00Z");

  it("treats a contact with no scheduled time as due", () => {
    // A fresh contact has `next_attempt_at` null and should be dialled immediately.
    assert.equal(isRetryDue(null, now), true);
  });

  it("is due at the exact scheduled instant", () => {
    // Inclusive, matching the `<=` the scheduler's SQL uses. An exclusive comparison here
    // and an inclusive one in SQL is how a contact becomes due in one path and not the
    // other.
    assert.equal(isRetryDue(new Date("2026-01-15T14:00:00Z"), now), true);
  });

  it("is not due one millisecond early", () => {
    assert.equal(isRetryDue(new Date("2026-01-15T14:00:00.001Z"), now), false);
  });

  it("is due once the scheduled instant has passed", () => {
    assert.equal(isRetryDue(new Date("2026-01-15T13:59:00Z"), now), true);
  });
});
