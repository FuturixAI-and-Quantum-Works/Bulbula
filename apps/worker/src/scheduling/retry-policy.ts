import { isTerminalStatus, type CallStatus, type RetryConfig } from "@voxai/core";

/**
 * Whether a finished call earns another attempt, and when.
 *
 * Pure functions over a `RetryConfig` and a call's outcome, with no database and no
 * clock of their own — every entry point takes the instant as an argument. That is
 * what makes the DST and ceiling cases testable at all: a policy that reads
 * `Date.now()` internally can only be tested by waiting.
 */

/**
 * Why a contact will not be retried.
 *
 * An enum rather than a boolean because the campaign runner writes a different
 * contact status for each: an exhausted contact is `failed`, a contact whose
 * outcome is not retryable is `done`. Collapsing them loses the distinction between
 * "we tried and could not reach them" and "we reached them".
 */
export const retryRefusals = [
  /** The call succeeded, or ended in a way no retry improves. */
  "outcome_not_retryable",
  /** `maxRetries` attempts after the first have already been made. */
  "attempts_exhausted",
  /** `maxRetries` is zero: retrying is switched off for this campaign. */
  "retries_disabled",
  /** The call has not finished yet, so there is nothing to decide. */
  "not_terminal",
] as const;

export type RetryRefusal = (typeof retryRefusals)[number];

export type RetryDecision =
  | {
      readonly shouldRetry: true;
      /** Earliest instant the next attempt may be placed. */
      readonly nextAttemptAt: Date;
      /** Which attempt this will be, counting the first call as 1. */
      readonly attemptNumber: number;
    }
  | { readonly shouldRetry: false; readonly reason: RetryRefusal };

/**
 * The delay before attempt number `attemptNumber`.
 *
 * `intervalsMinutes` is indexed by retry rather than by attempt: the first retry —
 * attempt 2 — uses `intervalsMinutes[0]`. The last value repeats when there are
 * more retries than intervals, which the schema documents and which is why this
 * clamps rather than indexing past the end.
 */
export function retryDelayMinutes(config: RetryConfig, attemptNumber: number): number {
  const intervals = config.intervalsMinutes;
  // `min(1)` on the schema guarantees a first element, but
  // `noUncheckedIndexedAccess` does not know that, and a non-null assertion is
  // banned. The fallback is never taken.
  const first = intervals[0] ?? 45;

  const retryIndex = attemptNumber - 2;
  if (retryIndex < 0) return first;

  const clamped = Math.min(retryIndex, intervals.length - 1);
  return intervals[clamped] ?? first;
}

/**
 * Whether an outcome is one this campaign retries.
 *
 * Reads `config.retryOn` rather than `@voxai/core`'s `retryableCallStatuses`. The
 * core list is only the *default* the schema fills in, and a campaign that
 * deliberately narrowed or widened it must be honoured — including a campaign that
 * added `failed`, which the default excludes for good reason but which a user may
 * choose after cleaning their list.
 */
export function isRetryableOutcome(config: RetryConfig, status: CallStatus): boolean {
  return config.retryOn.includes(status);
}

/**
 * Decides whether a contact gets another attempt.
 *
 * `attemptsMade` counts calls already placed, which is what `campaignContact.attempts`
 * holds. So a contact with `attempts = 1` and `maxRetries = 2` may be retried
 * twice more, and the ceiling is `attemptsMade > maxRetries`.
 */
export function decideRetry(params: {
  readonly config: RetryConfig;
  readonly status: CallStatus;
  readonly attemptsMade: number;
  /** When the call ended. The delay is measured from here, not from now. */
  readonly endedAt: Date;
}): RetryDecision {
  const { config, status, attemptsMade } = params;

  // Order matters. `not_terminal` first, because a call still in progress has no
  // outcome to judge and asking whether `in_progress` is retryable is a category
  // error — it would answer "no" and mark a live call as finished.
  if (!isTerminalStatus(status)) {
    return { shouldRetry: false, reason: "not_terminal" };
  }

  // `canceled` is terminal and could appear in a hand-edited `retryOn`, but a call
  // stopped by a user or by an aborted campaign must never be redialled: the whole
  // point of cancelling was to stop calling this person. Checked before the config
  // so no configuration can override it.
  if (status === "canceled") {
    return { shouldRetry: false, reason: "outcome_not_retryable" };
  }

  if (config.maxRetries === 0) {
    return { shouldRetry: false, reason: "retries_disabled" };
  }

  if (!isRetryableOutcome(config, status)) {
    return { shouldRetry: false, reason: "outcome_not_retryable" };
  }

  if (attemptsMade > config.maxRetries) {
    return { shouldRetry: false, reason: "attempts_exhausted" };
  }

  const attemptNumber = attemptsMade + 1;
  const delayMs = retryDelayMinutes(config, attemptNumber) * 60_000;

  return {
    shouldRetry: true,
    // Measured from when the call ended rather than from now, so a worker that
    // processes the outcome late does not push the retry further out. The interval
    // exists to put the second call at a different time of day from the first, and
    // anchoring it to our processing time would let queue lag distort that.
    nextAttemptAt: new Date(params.endedAt.getTime() + delayMs),
    attemptNumber,
  };
}

/**
 * Whether a scheduled retry is due.
 *
 * Trivial, and separate anyway: the scheduler compares in SQL for the bulk claim,
 * and this is the same comparison for the single-contact path. Two spellings of
 * `>=` in different places is how an off-by-one appears in one and not the other.
 */
export function isRetryDue(nextAttemptAt: Date | null, at: Date): boolean {
  if (nextAttemptAt === null) return true;
  return nextAttemptAt.getTime() <= at.getTime();
}
