import type { HangupReason } from "@voxai/core";
import type { TestCallFailure } from "./failure";

/**
 * Where a browser test call is in its life, as one value.
 *
 * A call passes through five waiting rooms (microphone prompt, server, socket, live, over)
 * and fails in several different ways. Held as separate booleans, "connecting and muted and
 * failed" is representable; held as this union it is not, and the panel switches on `phase`
 * once. The reducer is the only place a transition is decided, so a stale event, such as a
 * socket close arriving after the user already hung up, falls through and changes nothing.
 */

export type TestCallEnd = {
  readonly hangupReason: HangupReason;
  /** Written for the user. Present when the call failed. */
  readonly message?: string;
};

export type TestCallState =
  | { readonly phase: "idle" }
  | { readonly phase: "requesting_microphone" }
  | { readonly phase: "creating_call" }
  | { readonly phase: "connecting" }
  | { readonly phase: "live"; readonly isMuted: boolean }
  | { readonly phase: "ended"; readonly reason: TestCallEnd }
  | { readonly phase: "failed"; readonly failure: TestCallFailure };

export type TestCallEvent =
  | { readonly type: "start_requested" }
  | { readonly type: "microphone_granted" }
  | { readonly type: "call_created" }
  | { readonly type: "socket_opened" }
  | { readonly type: "mute_toggled" }
  | { readonly type: "engine_ended"; readonly reason: TestCallEnd }
  | { readonly type: "user_hung_up" }
  | { readonly type: "failed"; readonly failure: TestCallFailure }
  /** The socket closed. A failure unless the call was already over. */
  | { readonly type: "socket_closed" };

export const initialTestCallState: TestCallState = { phase: "idle" };

export function reduceTestCall(state: TestCallState, event: TestCallEvent): TestCallState {
  switch (event.type) {
    case "start_requested":
      return state.phase === "idle" || state.phase === "ended" || state.phase === "failed"
        ? { phase: "requesting_microphone" }
        : state;
    case "microphone_granted":
      return state.phase === "requesting_microphone" ? { phase: "creating_call" } : state;
    case "call_created":
      return state.phase === "creating_call" ? { phase: "connecting" } : state;
    case "socket_opened":
      return state.phase === "connecting" ? { phase: "live", isMuted: false } : state;
    case "mute_toggled":
      return state.phase === "live" ? { phase: "live", isMuted: !state.isMuted } : state;
    case "engine_ended":
      return isActive(state) ? { phase: "ended", reason: event.reason } : state;
    case "user_hung_up":
      return isActive(state)
        ? { phase: "ended", reason: { hangupReason: "caller_hangup" } }
        : state;
    case "failed":
      return isActive(state) ? { phase: "failed", failure: event.failure } : state;
    case "socket_closed":
      return state.phase === "connecting" || state.phase === "live"
        ? { phase: "failed", failure: { kind: "connection_lost" } }
        : state;
  }
}

/** A call is underway, from the first click until it ends or fails. */
export function isActive(state: TestCallState): boolean {
  return (
    state.phase === "requesting_microphone" ||
    state.phase === "creating_call" ||
    state.phase === "connecting" ||
    state.phase === "live"
  );
}

/** What to tell the user about how a call ended. */
export function describeEnd(reason: TestCallEnd): string {
  switch (reason.hangupReason) {
    case "caller_hangup":
      return "You ended the call.";
    case "agent_completed":
      return "The agent ended the call.";
    case "silence_timeout":
      return "The call ended after a long silence.";
    case "max_duration":
      return "The call reached its time limit.";
    case "provider_failure":
      return reason.message ?? "A provider failed during the call.";
    case "network_failure":
      return "The link to the engine was lost.";
    case "voicemail_detected":
    case "transferred":
    case "stopped_by_user":
    case "unknown":
      return reason.message ?? "The call ended.";
  }
}
