import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryJobQueue } from "./memory-queue";
import { backoffMs, type Job, type JobOutcome } from "./types";

/**
 * Tests for the queue's semantics.
 *
 * These are the properties every backend must have, stated as tests rather than as
 * prose: one job per idempotency key, retry with growing backoff, and a dead-letter path
 * that a job reaches rather than retrying forever. The in-process queue is what makes
 * them assertable without a broker — time is injected, so an eight-attempt backoff
 * sequence that would take twenty real minutes runs instantly.
 *
 * `postgres-queue.test.ts` checks the production queue against the same contract on a
 * real database.
 */

const campaignJob = (campaignId: string): Job => ({
  kind: "campaign.run",
  payload: { workspaceId: "11111111-1111-1111-1111-111111111111", campaignId },
});

/**
 * Randomness pinned to the midpoint, so the backoff curve rather than its jitter is
 * what a test observes. Hoisted rather than redeclared per test: four tests want the
 * same fixed value, and a second copy that drifted would make two tests disagree
 * about what "no jitter" means.
 */
const noJitter = () => 0.5;

/** A clock a test advances by hand. */
function fakeClock(startMs = 1_700_000_000_000) {
  let current = startMs;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe("enqueue idempotency", () => {
  it("collapses two enqueues with the same key into one job", async () => {
    // The property the whole service depends on. Two overlapping scheduler ticks both
    // notice the same due campaign; without this, both place calls.
    const queue = new MemoryJobQueue();
    const job = campaignJob("22222222-2222-2222-2222-222222222222");

    const first = await queue.enqueue(job, { idempotencyKey: "campaign-run:c1" });
    const second = await queue.enqueue(job, { idempotencyKey: "campaign-run:c1" });

    assert.equal(first.deduplicated, false);
    assert.equal(second.deduplicated, true);
    // Same job id, so the caller can tell it got the original back.
    assert.equal(second.id, first.id);
    assert.equal(queue.countOf("campaign.run"), 1);
  });

  it("keeps different keys separate", async () => {
    const queue = new MemoryJobQueue();

    await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
    await queue.enqueue(campaignJob("c2"), { idempotencyKey: "campaign-run:c2" });

    assert.equal(queue.countOf("campaign.run"), 2);
  });

  it("does not deduplicate across kinds that share a key", async () => {
    // Keys are namespaced per kind. Without that, a campaign id and a call id could
    // collide across kinds and one of the two jobs would silently vanish.
    const queue = new MemoryJobQueue();

    await queue.enqueue(campaignJob("shared"), { idempotencyKey: "shared" });
    await queue.enqueue(
      {
        kind: "usage.rollup",
        payload: { day: "2026-08-26" },
      },
      { idempotencyKey: "shared" },
    );

    assert.equal(queue.countOf("campaign.run"), 1);
    assert.equal(queue.countOf("usage.rollup"), 1);
  });

  it("enqueues every job when no key is given", async () => {
    // No key means no deduplication, which is the correct behaviour rather than an
    // implicit one — a caller that omits the key is asking for a second job.
    const queue = new MemoryJobQueue();

    await queue.enqueue(campaignJob("c1"));
    await queue.enqueue(campaignJob("c1"));

    assert.equal(queue.countOf("campaign.run"), 2);
  });

  it("allows a key to be reused once its job has finished", async () => {
    // The deduplication window must not be permanent, or a campaign could never be run a
    // second time. Getting this wrong in either direction is a bug: too long strands the
    // campaign, too short double-dials.
    const queue = new MemoryJobQueue({ autoRun: false });
    queue.register("campaign.run", async () => ({ status: "completed" }));

    const first = await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
    await queue.drain();

    const second = await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });

    assert.equal(second.deduplicated, false);
    assert.notEqual(second.id, first.id);
  });

  it("still deduplicates against a job that is only scheduled, not yet run", async () => {
    // A delayed job — a retry 45 minutes out — is live and must absorb a duplicate
    // enqueue. Otherwise every tick between now and then adds another.
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now });

    await queue.enqueue(campaignJob("c1"), {
      idempotencyKey: "campaign-run:c1",
      runAt: new Date(clock.now() + 2_700_000),
    });
    const second = await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });

    assert.equal(second.deduplicated, true);
    assert.equal(queue.countOf("campaign.run"), 1);
  });
});

describe("a repeated tick enqueues one job, not two", () => {
  it("produces one job when the same work is noticed five times", async () => {
    // The scheduler fires every five minutes and its ticks can overlap. This simulates
    // the enqueue half of five ticks seeing the same due campaign and the same
    // outstanding recording.
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now });

    for (let tick = 0; tick < 5; tick += 1) {
      await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
      await queue.enqueue(
        {
          kind: "recording.fetch",
          payload: {
            workspaceId: "11111111-1111-1111-1111-111111111111",
            callId: "33333333-3333-3333-3333-333333333333",
            recordingUrl: "https://carrier.example/recordings/abc.mp3",
          },
        },
        { idempotencyKey: "recording:33333333-3333-3333-3333-333333333333" },
      );
      await queue.enqueue(
        { kind: "usage.rollup", payload: { day: "2026-08-26" } },
        { idempotencyKey: "usage-rollup:2026-08-26" },
      );
      clock.advance(300_000);
    }

    assert.equal(queue.countOf("campaign.run"), 1);
    assert.equal(queue.countOf("recording.fetch"), 1);
    assert.equal(queue.countOf("usage.rollup"), 1);
  });

  it("runs the handler once even though the work was enqueued repeatedly", async () => {
    // Deduplication has to prevent the *work*, not merely the row. A queue that stored one
    // job but ran it per enqueue would place one call per tick.
    const queue = new MemoryJobQueue();
    let runs = 0;
    queue.register("campaign.run", async () => {
      runs += 1;
      return { status: "completed" };
    });

    for (let tick = 0; tick < 4; tick += 1) {
      await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
    }
    await queue.drain();

    assert.equal(runs, 1);
  });
});

describe("retry and dead-lettering", () => {
  it("retries a failing job up to its attempt ceiling, then dead-letters", async () => {
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now, random: noJitter });

    let attempts = 0;
    queue.register("campaign.run", async () => {
      attempts += 1;
      return { status: "retry", reason: "engine unreachable" };
    });

    await queue.enqueue(campaignJob("c1"), { maxAttempts: 3 });

    // Each drain runs whatever is due; advancing the clock past the backoff makes the
    // next attempt due. Ten minutes clears the backoff cap.
    for (let pass = 0; pass < 5; pass += 1) {
      await queue.drain();
      clock.advance(600_000);
    }

    assert.equal(attempts, 3, "should stop at the attempt ceiling");
    const dead = queue.deadLetters();
    assert.equal(dead.length, 1);
    assert.equal(dead[0]?.kind, "campaign.run");
    assert.match(dead[0]?.reason ?? "", /attempts exhausted/);
  });

  it("dead-letters immediately when a handler says the failure is permanent", async () => {
    // A 404 from a provider whose retention window closed, or a malformed payload. Burning
    // seven more attempts on it would bury the real signal.
    const queue = new MemoryJobQueue({ autoRun: false });
    queue.register("recording.fetch", async () => ({
      status: "dead_letter",
      reason: "recording deleted by provider",
    }));

    await queue.enqueue({
      kind: "recording.fetch",
      payload: {
        workspaceId: "11111111-1111-1111-1111-111111111111",
        callId: "33333333-3333-3333-3333-333333333333",
        recordingUrl: "https://carrier.example/gone.mp3",
      },
    });
    await queue.drain();

    const dead = queue.deadLetters();
    assert.equal(dead.length, 1);
    // One attempt, not the eight `defaultAttempts` allows.
    assert.equal(dead[0]?.attempt, 1);
    assert.equal(dead[0]?.reason, "recording deleted by provider");
  });

  it("does not retry a skipped job", async () => {
    // `skipped` means the work was already done or no longer applies, which under
    // at-least-once delivery is normal traffic rather than an anomaly.
    const queue = new MemoryJobQueue({ autoRun: false });
    let runs = 0;
    queue.register("campaign.run", async () => {
      runs += 1;
      return { status: "skipped", reason: "campaign is paused" };
    });

    await queue.enqueue(campaignJob("c1"));
    await queue.drain();
    await queue.drain();

    assert.equal(runs, 1);
    assert.equal(queue.deadLetters().length, 0);
    assert.equal(queue.pending().length, 0);
  });

  it("treats a handler that throws as a retryable failure rather than losing the job", async () => {
    // A throwing handler is a bug in the handler, but the queue still has to decide
    // something — and silently dropping work over an unhandled rejection is the worst of
    // the options.
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now, random: noJitter });

    let attempts = 0;
    queue.register("campaign.run", async () => {
      attempts += 1;
      throw new Error("null pointer somewhere");
    });

    await queue.enqueue(campaignJob("c1"), { maxAttempts: 2 });
    for (let pass = 0; pass < 3; pass += 1) {
      await queue.drain();
      clock.advance(600_000);
    }

    assert.equal(attempts, 2);
    assert.equal(queue.deadLetters().length, 1);
  });

  it("dead-letters a kind with no registered handler rather than retrying it", async () => {
    // No number of attempts registers a handler, so this is a wiring bug and retrying
    // would only delay finding it.
    const queue = new MemoryJobQueue({ autoRun: false });

    await queue.enqueue(campaignJob("c1"));
    await queue.drain();

    const dead = queue.deadLetters();
    assert.equal(dead.length, 1);
    assert.equal(dead[0]?.reason, "no handler registered");
  });

  it("does not run a delayed job before its time", async () => {
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now });

    let runs = 0;
    queue.register("campaign.run", async () => {
      runs += 1;
      return { status: "completed" };
    });

    await queue.enqueue(campaignJob("c1"), { runAt: new Date(clock.now() + 60_000) });
    await queue.drain();
    assert.equal(runs, 0, "a delayed job ran early");

    clock.advance(60_000);
    await queue.drain();
    assert.equal(runs, 1);
  });

  it("reports the attempt number to the handler", async () => {
    // Handlers log this. They must never branch on it for correctness — that is what the
    // database constraints are for — but a jump straight to a high attempt is worth
    // seeing in a log.
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now, random: noJitter });

    const seen: number[] = [];
    queue.register("campaign.run", async (delivered): Promise<JobOutcome> => {
      seen.push(delivered.attempt);
      return delivered.attempt < 3 ? { status: "retry", reason: "flaky" } : { status: "completed" };
    });

    await queue.enqueue(campaignJob("c1"), { maxAttempts: 5 });
    for (let pass = 0; pass < 4; pass += 1) {
      await queue.drain();
      clock.advance(600_000);
    }

    assert.deepEqual(seen, [1, 2, 3]);
  });

  it("passes the idempotency key through to the handler", async () => {
    // The webhook handler sends this to the customer as `x-voxai-delivery-id`, which is
    // how they deduplicate a retried delivery.
    const queue = new MemoryJobQueue();
    let seenKey: string | undefined;
    queue.register("campaign.run", async (delivered) => {
      seenKey = delivered.idempotencyKey;
      return { status: "completed" };
    });

    await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
    await queue.drain();

    assert.equal(seenKey, "campaign-run:c1");
  });
});

describe("running a job again", () => {
  it("runs the same job again at the time it asked for, holding its key throughout", async () => {
    // A campaign runner places one batch and asks for another pass. Enqueueing a
    // successor from inside the handler lost it, because the running job still held the
    // key; `again` keeps the one job instead.
    const clock = fakeClock();
    const queue = new MemoryJobQueue({ now: clock.now });
    const attempts: number[] = [];
    queue.register("campaign.run", async (delivered): Promise<JobOutcome> => {
      attempts.push(delivered.attempt);
      return attempts.length < 3
        ? { status: "again", runAt: new Date(clock.now() + 5_000) }
        : { status: "completed" };
    });

    const { id } = await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
    await queue.drain();
    assert.equal(attempts.length, 1);

    // Between passes the key is still taken, so a tick noticing the campaign adds nothing.
    const fromTick = await queue.enqueue(campaignJob("c1"), { idempotencyKey: "campaign-run:c1" });
    assert.equal(fromTick.deduplicated, true);
    assert.equal(fromTick.id, id);

    await queue.drain();
    assert.equal(attempts.length, 1, "ran again before its time");
    for (let pass = 0; pass < 2; pass += 1) {
      clock.advance(5_000);
      await queue.drain();
    }

    // Each pass is a first attempt: running again is not a failure.
    assert.deepEqual(attempts, [1, 1, 1]);
    assert.equal(queue.countOf("campaign.run"), 1);
  });
});

describe("backoffMs", () => {
  it("grows with the attempt number", () => {
    const first = backoffMs(1, noJitter);
    const second = backoffMs(2, noJitter);
    const third = backoffMs(3, noJitter);

    assert.ok(second > first, "backoff did not grow");
    assert.ok(third > second, "backoff did not keep growing");
  });

  it("caps the base so late attempts still run inside a useful window", () => {
    // The cap matters more than the curve. Uncapped exponential backoff over eight
    // attempts reaches several hours, by which time a carrier has deleted the recording
    // the job exists to fetch.
    for (const attempt of [8, 12, 30]) {
      assert.ok(
        backoffMs(attempt, () => 1) <= 600_000,
        `attempt ${attempt} exceeded the ten-minute cap`,
      );
    }
  });

  it("jitters within half of the base", () => {
    // Not decoration: when a provider has an outage every job fails at once, and an
    // unjittered backoff reconverges the whole backlog onto the same instant and hits the
    // recovering provider with all of it.
    const low = backoffMs(4, () => 0);
    const high = backoffMs(4, () => 0.999);

    assert.notEqual(low, high, "backoff is not jittered");
    // Full base for attempt 4 is 5s * 2^3 = 40s; jitter spans [0.5, 1.0) of it.
    assert.equal(low, 20_000);
    assert.ok(high > 20_000 && high <= 40_000);
  });

  it("never returns a negative or zero delay", () => {
    for (const attempt of [0, 1, 5, 20]) {
      assert.ok(
        backoffMs(attempt, () => 0) > 0,
        `attempt ${attempt} produced a non-positive delay`,
      );
    }
  });
});
