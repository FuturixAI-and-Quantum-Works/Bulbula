import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ProviderKind } from "@voxai/core";
import {
  buildAttentionItems,
  buildSetupSteps,
  computeDelta,
  effectiveCallStatus,
  findNumberProblems,
  groupFailures,
  isSetupComplete,
  liveCallCutoff,
  summariseHourlyCalls,
  type FailedCallRow,
  type HourBucket,
  type NumberRow,
} from "./overview-metrics";

const bucket = (hoursAgo: number, overrides: Partial<HourBucket> = {}): HourBucket => ({
  hoursAgo,
  calls: 0,
  settled: 0,
  answered: 0,
  answeredDurationSec: 0,
  p50ResponseMs: null,
  ...overrides,
});

describe("summariseHourlyCalls", () => {
  it("sums the last 24 hours and the 24 before separately", () => {
    const stats = summariseHourlyCalls(
      [
        bucket(0, { calls: 4, settled: 4, answered: 3, answeredDurationSec: 300 }),
        bucket(23, { calls: 6, settled: 5, answered: 2, answeredDurationSec: 100 }),
        bucket(24, { calls: 5, settled: 5, answered: 5, answeredDurationSec: 500 }),
        bucket(47, { calls: 5, settled: 5, answered: 0 }),
      ],
      { current: 900, previous: 1100 },
    );

    assert.equal(stats.calls.value, 10);
    assert.equal(stats.calls.previous, 10);
    // 5 answered of 9 finished, not of the 10 attempted: the other one is still ringing.
    assert.equal(stats.answerRate.value, 5 / 9);
    assert.equal(stats.answerRate.previous, 0.5);
    assert.equal(stats.averageDurationSec.value, 80);
    assert.equal(stats.averageDurationSec.previous, 100);
    assert.equal(stats.p50LatencyMs.value, 900);
    assert.equal(stats.p50LatencyMs.previous, 1100);
  });

  it("returns a zero count but null rates for a workspace with no calls", () => {
    const stats = summariseHourlyCalls([], { current: null, previous: null });

    assert.equal(stats.calls.value, 0);
    assert.equal(stats.answerRate.value, null);
    assert.equal(stats.averageDurationSec.value, null);
    assert.equal(stats.p50LatencyMs.value, null);
    assert.deepEqual(stats.answerRate.series, []);
  });

  it("zero-fills the call trend to 24 points, oldest first", () => {
    const stats = summariseHourlyCalls(
      [bucket(23, { calls: 7 }), bucket(0, { calls: 2 }), bucket(30, { calls: 99 })],
      { current: null, previous: null },
    );

    assert.equal(stats.calls.series.length, 24);
    assert.equal(stats.calls.series[0], 7);
    assert.equal(stats.calls.series[23], 2);
    assert.equal(stats.calls.series[10], 0);
  });

  it("leaves hours with nothing to divide out of the rate trend instead of plotting zero", () => {
    const stats = summariseHourlyCalls(
      [
        bucket(5, { calls: 2, settled: 2, answered: 1, answeredDurationSec: 60 }),
        // Everything still ringing: no finished call, so no rate for this hour.
        bucket(4, { calls: 3, settled: 0 }),
        bucket(3, { calls: 1, settled: 1, answered: 1, answeredDurationSec: 30 }),
      ],
      { current: null, previous: null },
    );

    assert.deepEqual(stats.answerRate.series, [0.5, 1]);
    assert.deepEqual(stats.averageDurationSec.series, [60, 30]);
  });

  it("totals talk time over answered calls and zero-fills its trend", () => {
    const stats = summariseHourlyCalls(
      [
        bucket(0, { calls: 2, settled: 2, answered: 2, answeredDurationSec: 400 }),
        bucket(3, { calls: 1, settled: 1, answered: 1, answeredDurationSec: 200 }),
        bucket(30, { calls: 1, settled: 1, answered: 1, answeredDurationSec: 90 }),
      ],
      { current: null, previous: null },
    );

    assert.equal(stats.talkTimeSec.value, 600);
    assert.equal(stats.talkTimeSec.previous, 90);
    assert.equal(stats.talkTimeSec.series.length, 24);
    assert.equal(stats.talkTimeSec.series[23], 400);
    assert.equal(stats.talkTimeSec.series[20], 200);
    assert.equal(stats.talkTimeSec.series[10], 0);
  });

  it("has no talk time to show when no call was answered", () => {
    const stats = summariseHourlyCalls([bucket(2, { calls: 3, settled: 3, answered: 0 })], {
      current: null,
      previous: null,
    });

    assert.equal(stats.talkTimeSec.value, null);
    assert.equal(stats.talkTimeSec.previous, null);
  });

  it("ignores buckets outside the 48-hour range", () => {
    const stats = summariseHourlyCalls([bucket(-1, { calls: 5 }), bucket(48, { calls: 5 })], {
      current: null,
      previous: null,
    });
    assert.equal(stats.calls.value, 0);
    assert.equal(stats.calls.previous, 0);
  });
});

describe("effectiveCallStatus", () => {
  const now = new Date("2026-10-14T12:00:00.000Z");
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);

  it("keeps a recent unfinished call live", () => {
    assert.equal(effectiveCallStatus("in_progress", hoursAgo(0.5), now), "in_progress");
    assert.equal(effectiveCallStatus("ringing", hoursAgo(0.1), now), "ringing");
  });

  it("agrees with the live filter at its boundary", () => {
    const cutoff = liveCallCutoff(now);
    assert.equal(effectiveCallStatus("in_progress", cutoff, now), "in_progress");
    assert.notEqual(
      effectiveCallStatus("in_progress", new Date(cutoff.getTime() - 1), now),
      "in_progress",
    );
  });

  it("shows a call stranded in progress for months as dropped, never live", () => {
    const status = effectiveCallStatus("in_progress", new Date("2026-08-14T12:00:00Z"), now);
    assert.equal(status, "disconnected");
  });

  it("shows a call stranded ringing as unanswered", () => {
    assert.equal(effectiveCallStatus("ringing", hoursAgo(7), now), "no_answer");
  });

  it("leaves every finished or not-yet-started status alone, however old", () => {
    for (const status of ["completed", "failed", "busy", "queued", "initiated"] as const) {
      assert.equal(effectiveCallStatus(status, hoursAgo(24 * 60), now), status);
    }
  });
});

describe("computeDelta", () => {
  it("shows nothing when either side is missing", () => {
    assert.equal(computeDelta("rate", null, 0.5), null);
    assert.equal(computeDelta("latency", 800, null), null);
  });

  it("measures a rate in points, and calls a rise good", () => {
    assert.deepEqual(computeDelta("rate", 0.72, 0.68), {
      direction: "up",
      label: "+4 pts",
      sentiment: "good",
    });
    assert.deepEqual(computeDelta("rate", 0.6, 0.68), {
      direction: "down",
      label: "-8 pts",
      sentiment: "bad",
    });
    assert.equal(computeDelta("rate", 0.5, 0.5)?.direction, "flat");
  });

  it("measures volume as a neutral relative change", () => {
    assert.deepEqual(computeDelta("volume", 150, 100), {
      direction: "up",
      label: "+50%",
      sentiment: "neutral",
    });
    assert.deepEqual(computeDelta("volume", 50, 100), {
      direction: "down",
      label: "-50%",
      sentiment: "neutral",
    });
  });

  it("calls lower latency good and higher latency bad", () => {
    assert.equal(computeDelta("latency", 800, 1000)?.sentiment, "good");
    assert.equal(computeDelta("latency", 1200, 1000)?.sentiment, "bad");
  });

  it("says New for calls appearing from nothing and nothing for other kinds", () => {
    assert.deepEqual(computeDelta("volume", 3, 0), {
      direction: "up",
      label: "New",
      sentiment: "neutral",
    });
    assert.equal(computeDelta("volume", 0, 0), null);
    assert.equal(computeDelta("duration", 90, 0), null);
  });

  it("caps an absurd relative change instead of printing it", () => {
    assert.equal(computeDelta("volume", 4400, 100)?.label, ">+999%");
  });
});

const failure = (id: string, overrides: Partial<FailedCallRow> = {}): FailedCallRow => ({
  id,
  agentId: "agent-a",
  agentName: "Sales",
  status: "failed",
  hangupReason: null,
  errorMessage: null,
  createdAt: new Date("2026-10-14T10:00:00Z"),
  ...overrides,
});

describe("groupFailures", () => {
  it("folds one agent's identical failures into a single entry led by the newest call", () => {
    const groups = groupFailures([
      failure("newest", {
        errorMessage: "Invalid API key",
        createdAt: new Date("2026-10-14T11:00:00Z"),
      }),
      failure("older", { errorMessage: "Invalid API key" }),
      failure("other-agent", {
        agentId: "agent-b",
        agentName: "Support",
        errorMessage: "Invalid API key",
      }),
    ]);

    assert.equal(groups.length, 2);
    const sales = groups.find((group) => group.agentId === "agent-a");
    assert.equal(sales?.count, 2);
    assert.equal(sales?.latestCallId, "newest");
  });

  it("falls back from the error message to the hangup reason to the status", () => {
    const groups = groupFailures([
      failure("a", { agentId: "1", hangupReason: "provider_failure" }),
      failure("b", { agentId: "2", status: "disconnected" }),
    ]);
    const reasons = groups.map((group) => group.reason).toSorted();
    assert.deepEqual(reasons, ["Dropped", "Provider failed"]);
  });

  it("puts the biggest group first", () => {
    const groups = groupFailures([
      failure("x", { agentId: "small", errorMessage: "one" }),
      failure("y", { agentId: "big", errorMessage: "two" }),
      failure("z", { agentId: "big", errorMessage: "two" }),
    ]);
    assert.equal(groups[0]?.agentId, "big");
  });
});

const number = (overrides: Partial<NumberRow> = {}): NumberRow => ({
  id: "n1",
  e164: "+14155550142",
  provider: "twilio",
  voiceEnabled: true,
  inboundAgentId: "agent-a",
  agentName: "Sales",
  agentCurrentVersion: 3,
  agentArchived: false,
  ...overrides,
});

const carrierName = (id: string) => (id === "twilio" ? "Twilio" : id);

describe("findNumberProblems", () => {
  const connected = new Set(["twilio"]);

  it("passes a number whose carrier is connected and whose agent is live", () => {
    assert.deepEqual(findNumberProblems([number()], connected, carrierName), []);
  });

  it("flags a number with no agent", () => {
    const [problem] = findNumberProblems(
      [number({ inboundAgentId: null, agentName: null })],
      connected,
      carrierName,
    );
    assert.equal(problem?.kind, "no_agent");
  });

  it("flags an archived agent and a draft that was never saved", () => {
    const problems = findNumberProblems(
      [number({ id: "a", agentArchived: true }), number({ id: "b", agentCurrentVersion: null })],
      connected,
      carrierName,
    );
    assert.deepEqual(
      problems.map((problem) => problem.kind),
      ["agent_not_live", "agent_not_live"],
    );
    assert.match(problems[0]?.detail ?? "", /archived/);
    assert.match(problems[1]?.detail ?? "", /draft/);
  });

  it("reports a missing carrier before anything else about the number", () => {
    const [problem] = findNumberProblems(
      [number({ provider: "telnyx", inboundAgentId: null })],
      connected,
      carrierName,
    );
    assert.equal(problem?.kind, "carrier_not_connected");
  });

  it("ignores a number that is not meant to take voice calls", () => {
    assert.deepEqual(
      findNumberProblems(
        [number({ voiceEnabled: false, inboundAgentId: null })],
        connected,
        carrierName,
      ),
      [],
    );
  });
});

describe("buildAttentionItems", () => {
  it("orders connections, then failed calls, then numbers, each linking to its fix", () => {
    const items = buildAttentionItems({
      failingProviders: [
        { kind: "llm", provider: "openai", name: "OpenAI", message: "401 invalid key" },
      ],
      failureGroups: groupFailures([failure("call-1", { errorMessage: "Boom" })]),
      numberProblems: [
        { numberId: "n1", e164: "+1415", kind: "no_agent", detail: "No agent answers it." },
      ],
    });

    assert.deepEqual(
      items.map((item) => item.kind),
      ["provider", "failed_calls", "number"],
    );
    assert.deepEqual(
      items.map((item) => item.href),
      ["/settings/providers", "/calls/call-1", "/numbers"],
    );
    assert.equal(items[0]?.tone, "danger");
    assert.equal(items[2]?.tone, "warning");
  });

  it("is empty when nothing is wrong", () => {
    assert.deepEqual(
      buildAttentionItems({ failingProviders: [], failureGroups: [], numberProblems: [] }),
      [],
    );
  });

  it("lists at most three of each kind", () => {
    const failingProviders = ["a", "b", "c", "d"].map((id) => ({
      kind: "stt" as const,
      provider: id,
      name: id,
      message: "bad",
    }));
    const items = buildAttentionItems({ failingProviders, failureGroups: [], numberProblems: [] });
    assert.equal(items.length, 3);
  });
});

describe("setup checklist", () => {
  const allKinds = new Set<ProviderKind>(["stt", "llm", "tts", "telephony"]);

  it("starts a new workspace with every step open", () => {
    const steps = buildSetupSteps({
      connectedKinds: new Set(),
      agentCount: 0,
      firstAgentId: null,
      numberCount: 0,
      callCount: 0,
    });
    assert.deepEqual(
      steps.map((step) => step.isDone),
      [false, false, false, false],
    );
    assert.match(steps[0]?.detail ?? "", /transcription, a model, speech and telephony/);
    assert.equal(isSetupComplete(steps), false);
  });

  it("names only the provider kinds still missing", () => {
    const steps = buildSetupSteps({
      connectedKinds: new Set<ProviderKind>(["llm", "stt"]),
      agentCount: 0,
      firstAgentId: null,
      numberCount: 0,
      callCount: 0,
    });
    assert.equal(steps[0]?.detail, "Still needed: speech and telephony.");
    assert.equal(steps[0]?.isDone, false);
  });

  it("counts providers done without a knowledge provider", () => {
    const steps = buildSetupSteps({
      connectedKinds: allKinds,
      agentCount: 0,
      firstAgentId: null,
      numberCount: 0,
      callCount: 0,
    });
    assert.equal(steps[0]?.isDone, true);
    assert.doesNotMatch(steps[0]?.detail ?? "", /knowledge/i);
  });

  it("sends the test-call step to the first agent once there is one", () => {
    const steps = buildSetupSteps({
      connectedKinds: allKinds,
      agentCount: 1,
      firstAgentId: "agent-1",
      numberCount: 0,
      callCount: 0,
    });
    assert.equal(steps[3]?.href, "/agents/agent-1");
    assert.equal(steps[1]?.isDone, true);
  });

  it("is complete only when every step is, so the page can hide it", () => {
    const steps = buildSetupSteps({
      connectedKinds: allKinds,
      agentCount: 2,
      firstAgentId: "agent-1",
      numberCount: 1,
      callCount: 5,
    });
    assert.equal(isSetupComplete(steps), true);
  });
});
