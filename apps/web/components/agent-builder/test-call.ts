import type { AgentState } from "@voxai/ui";
import type { TestCallState } from "../../lib/test-call/call-state";
import type { TestCallTurn } from "../../lib/test-call/transcript";

export type { TestCallState, TestCallTurn };

/**
 * The contract between the "Talk to agent" panel and whatever runs the call.
 *
 * The panel draws a `TestCallSession` and nothing else: it does not open a socket, ask for
 * the microphone, or know what an engine is. `useTestCall` supplies the session.
 */

/**
 * Where the call is in its life, coarsely. `call` carries the detail.
 *
 * A failed call reads as `idle`, because the next click starts a fresh one.
 */
export type TestCallPhase = "idle" | "connecting" | "live" | "ended";

export type TestCallAvailability =
  | { readonly status: "available" }
  /** `reason` is shown to the user verbatim, so it is written for them. */
  | { readonly status: "unavailable"; readonly reason: string };

export type TestCallSession = {
  readonly availability: TestCallAvailability;
  readonly phase: TestCallPhase;
  /** The full state, including why a call ended or failed. */
  readonly call: TestCallState;
  /** What the agent is doing, which colours the orb. */
  readonly agentState: AgentState;
  /** The agent's output amplitude, 0 to 1, for the orb. */
  readonly level: number;
  /** The caller's microphone amplitude, 0 to 1. Zero while muted. */
  readonly microphoneLevel: number;
  /** The caller's microphone, for the waveform. Absent until a call is live. */
  readonly microphone: MediaStream | undefined;
  readonly turns: readonly TestCallTurn[];
  readonly isMuted: boolean;
  /** Starts a call against the agent's live version. Never called while unavailable. */
  readonly start: () => void;
  readonly end: () => void;
  readonly toggleMute: () => void;
};

export function phaseOf(call: TestCallState): TestCallPhase {
  switch (call.phase) {
    case "idle":
    case "failed":
      return "idle";
    case "requesting_microphone":
    case "creating_call":
    case "connecting":
      return "connecting";
    case "live":
      return "live";
    case "ended":
      return "ended";
  }
}
