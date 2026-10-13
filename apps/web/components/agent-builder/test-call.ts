import type { AgentState } from "@voxai/ui";

/**
 * The contract between the "Talk to agent" panel and whatever runs the call.
 *
 * The panel draws a `TestCallSession` and nothing else: it does not open a socket,
 * ask for the microphone, or know what an engine is. The in-browser call (Track D1)
 * supplies a hook that returns this shape, and the panel needs no change to start
 * working. Until that exists, `comingSoonTestCall` stands in with the call marked
 * unavailable and a reason the panel shows as it is.
 */

/** Where the call is in its life. */
export type TestCallPhase = "idle" | "connecting" | "live" | "ended";

/** One side's contribution to the transcript. */
export type TestCallTurn = {
  readonly id: string;
  readonly role: "user" | "agent";
  readonly text: string;
  /** More text is still arriving for this turn. */
  readonly isStreaming: boolean;
  /** The speaker was cut off mid-sentence. */
  readonly wasInterrupted: boolean;
};

export type TestCallAvailability =
  | { readonly status: "available" }
  /** `reason` is shown to the user verbatim, so it is written for them. */
  | { readonly status: "unavailable"; readonly reason: string };

export type TestCallSession = {
  readonly availability: TestCallAvailability;
  readonly phase: TestCallPhase;
  /** What the agent is doing, which colours the orb. */
  readonly agentState: AgentState;
  /** The agent's output amplitude, 0 to 1, for the orb. */
  readonly level: number;
  /** The caller's microphone, for the waveform. Absent until a call is live. */
  readonly microphone: MediaStream | undefined;
  readonly turns: readonly TestCallTurn[];
  /** Starts a call against the agent's live version. Never called while unavailable. */
  readonly start: () => void;
  readonly end: () => void;
};

/**
 * The session used until the in-browser call exists.
 *
 * A constant rather than a hook, because there is nothing to subscribe to. When the
 * real hook lands, the builder swaps this for its return value and deletes this.
 */
export const comingSoonTestCall: TestCallSession = {
  availability: {
    status: "unavailable",
    reason:
      "The engine path for in-browser calls is not built yet (Track D). Until then, bind a number to this agent on the Telephony section and call it to hear your changes.",
  },
  phase: "idle",
  agentState: "idle",
  level: 0,
  microphone: undefined,
  turns: [],
  start: () => undefined,
  end: () => undefined,
};
