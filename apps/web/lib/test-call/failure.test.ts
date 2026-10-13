import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeFailure, type TestCallFailure } from "./failure";

describe("describeFailure", () => {
  it("shows the engine's own message for the failures that carry one", () => {
    const failures: TestCallFailure[] = [
      { kind: "provider_not_connected", message: "Connect ElevenLabs." },
      { kind: "busy", message: "Too many test calls are running." },
      { kind: "engine_error", message: "Save the agent first." },
    ];
    assert.deepEqual(
      failures.map((failure) => describeFailure(failure).body),
      ["Connect ElevenLabs.", "Too many test calls are running.", "Save the agent first."],
    );
  });

  it("links to provider settings only when a provider is the problem", () => {
    assert.equal(
      describeFailure({ kind: "provider_not_connected", message: "x" }).fix,
      "provider_settings",
    );
    assert.equal(describeFailure({ kind: "microphone_denied" }).fix, null);
    assert.equal(describeFailure({ kind: "engine_unreachable" }).fix, null);
  });

  it("tells a blocked microphone apart from a missing one", () => {
    assert.notEqual(
      describeFailure({ kind: "microphone_denied" }).title,
      describeFailure({ kind: "microphone_unavailable" }).title,
    );
  });
});
