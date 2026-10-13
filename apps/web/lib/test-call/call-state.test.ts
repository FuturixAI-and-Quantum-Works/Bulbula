import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  describeEnd,
  initialTestCallState,
  reduceTestCall,
  type TestCallEvent,
  type TestCallState,
} from "./call-state";

function run(events: readonly TestCallEvent[], from: TestCallState = initialTestCallState) {
  return events.reduce(reduceTestCall, from);
}

const toLive: TestCallEvent[] = [
  { type: "start_requested" },
  { type: "microphone_granted" },
  { type: "call_created" },
  { type: "socket_opened" },
];

describe("reduceTestCall", () => {
  it("walks the happy path in order", () => {
    assert.deepEqual(
      [1, 2, 3, 4].map((count) => run(toLive.slice(0, count)).phase),
      ["requesting_microphone", "creating_call", "connecting", "live"],
    );
  });

  it("toggles mute only while live", () => {
    const muted = run([...toLive, { type: "mute_toggled" }]);
    assert.deepEqual(muted, { phase: "live", isMuted: true });
    assert.deepEqual(run([{ type: "mute_toggled" }, { type: "mute_toggled" }]), { phase: "idle" });
    assert.deepEqual(run([{ type: "mute_toggled" }], muted), { phase: "live", isMuted: false });
  });

  it("ends with the engine's reason", () => {
    const reason = { hangupReason: "silence_timeout" } as const;
    assert.deepEqual(run([...toLive, { type: "engine_ended", reason }]), {
      phase: "ended",
      reason,
    });
  });

  it("records the user hanging up as a caller hangup", () => {
    assert.deepEqual(run([...toLive, { type: "user_hung_up" }]), {
      phase: "ended",
      reason: { hangupReason: "caller_hangup" },
    });
  });

  it("fails at any waiting stage and keeps the failure", () => {
    const failure = { kind: "microphone_denied" } as const;
    assert.deepEqual(run([{ type: "start_requested" }, { type: "failed", failure }]), {
      phase: "failed",
      failure,
    });
  });

  it("treats a socket close during the call as a lost connection", () => {
    assert.deepEqual(run([...toLive, { type: "socket_closed" }]), {
      phase: "failed",
      failure: { kind: "connection_lost" },
    });
  });

  it("ignores the socket closing after the call already ended", () => {
    const ended = run([
      ...toLive,
      { type: "engine_ended", reason: { hangupReason: "agent_completed" } },
    ]);
    assert.deepEqual(run([{ type: "socket_closed" }], ended), ended);
    const hungUp = run([...toLive, { type: "user_hung_up" }]);
    assert.deepEqual(run([{ type: "socket_closed" }], hungUp), hungUp);
  });

  it("ignores events that do not fit the current phase", () => {
    assert.deepEqual(run([{ type: "call_created" }]), { phase: "idle" });
    assert.deepEqual(run([{ type: "socket_opened" }]), { phase: "idle" });
    assert.deepEqual(run([{ type: "start_requested" }], run(toLive)), {
      phase: "live",
      isMuted: false,
    });
    assert.deepEqual(run([{ type: "failed", failure: { kind: "connection_lost" } }]), {
      phase: "idle",
    });
  });

  it("can start again after ending or failing", () => {
    const failed = run([
      { type: "start_requested" },
      { type: "failed", failure: { kind: "busy", message: "x" } },
    ]);
    assert.equal(run([{ type: "start_requested" }], failed).phase, "requesting_microphone");
    const ended = run([...toLive, { type: "user_hung_up" }]);
    assert.equal(run([{ type: "start_requested" }], ended).phase, "requesting_microphone");
  });
});

describe("describeEnd", () => {
  it("writes plain copy for each way a call ends", () => {
    assert.equal(describeEnd({ hangupReason: "caller_hangup" }), "You ended the call.");
    assert.equal(describeEnd({ hangupReason: "agent_completed" }), "The agent ended the call.");
    assert.equal(
      describeEnd({ hangupReason: "silence_timeout" }),
      "The call ended after a long silence.",
    );
    assert.equal(describeEnd({ hangupReason: "max_duration" }), "The call reached its time limit.");
    assert.equal(
      describeEnd({ hangupReason: "network_failure" }),
      "The link to the engine was lost.",
    );
  });

  it("shows the engine's message on a provider failure", () => {
    assert.equal(
      describeEnd({ hangupReason: "provider_failure", message: "The voice provider timed out." }),
      "The voice provider timed out.",
    );
    assert.equal(
      describeEnd({ hangupReason: "provider_failure" }),
      "A provider failed during the call.",
    );
  });
});
