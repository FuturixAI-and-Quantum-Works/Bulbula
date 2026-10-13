import type { AgentState } from "@voxai/ui";
import type { TurnLatency } from "@voxai/core";

/**
 * The live transcript of a test call, and what the agent is doing, as pure state.
 *
 * The engine reports speech in two stages. `user_speech` carries the transcriber's running
 * guess at the current utterance, which the panel shows as a streaming bubble. When the
 * utterance is final the engine sends a `turn`, and that final text replaces the bubble.
 * Agent turns arrive only in their final form.
 */

export type TestCallTurn = {
  readonly id: string;
  readonly role: "user" | "agent";
  readonly text: string;
  /** More text is still arriving for this turn. */
  readonly isStreaming: boolean;
  /** The speaker was cut off mid-sentence. */
  readonly wasInterrupted: boolean;
  /** Measured response time. Only agent turns carry it. */
  readonly latency?: TurnLatency;
};

export type TranscriptState = {
  readonly turns: readonly TestCallTurn[];
  /** The caller's utterance so far, not yet final. Empty when they are not speaking. */
  readonly partialUserText: string;
  /** The caller finished a turn and the agent has not made a sound or answered yet. */
  readonly isAwaitingAgent: boolean;
};

export const initialTranscript: TranscriptState = {
  turns: [],
  partialUserText: "",
  isAwaitingAgent: false,
};

export type FinalTurn = {
  readonly sequence: number;
  readonly role: "user" | "agent";
  readonly text: string;
  readonly interrupted: boolean;
  readonly latency?: TurnLatency | undefined;
};

export type TranscriptEvent =
  | { readonly type: "user_speech"; readonly text: string }
  | { readonly type: "turn"; readonly turn: FinalTurn }
  /** Agent audio reached the browser. */
  | { readonly type: "agent_audio" }
  | { readonly type: "reset" };

function toTurn(turn: FinalTurn): TestCallTurn {
  const base = {
    id: `turn-${turn.sequence}`,
    role: turn.role,
    text: turn.text,
    isStreaming: false,
    wasInterrupted: turn.interrupted,
  };
  return turn.latency === undefined ? base : { ...base, latency: turn.latency };
}

export function reduceTranscript(state: TranscriptState, event: TranscriptEvent): TranscriptState {
  switch (event.type) {
    case "user_speech":
      return { ...state, partialUserText: event.text.trim() };
    case "turn": {
      const incoming = toTurn(event.turn);
      // The engine may repeat a sequence number, for example to mark a turn interrupted
      // after the fact, so a repeat replaces the earlier copy instead of duplicating it.
      const exists = state.turns.some((turn) => turn.id === incoming.id);
      const turns = exists
        ? state.turns.map((turn) => (turn.id === incoming.id ? incoming : turn))
        : [...state.turns, incoming];
      return event.turn.role === "user"
        ? { turns, partialUserText: "", isAwaitingAgent: true }
        : { ...state, turns, isAwaitingAgent: false };
    }
    case "agent_audio":
      return state.isAwaitingAgent ? { ...state, isAwaitingAgent: false } : state;
    case "reset":
      return initialTranscript;
  }
}

const STREAMING_USER_ID = "user-speech";

/**
 * The turns to draw: the final ones, then the caller's bubble while they are mid-sentence.
 * Once the call is over that bubble can never become final, so it is dropped.
 */
export function visibleTurns(
  state: TranscriptState,
  isCallActive: boolean,
): readonly TestCallTurn[] {
  if (state.partialUserText === "" || !isCallActive) {
    return state.turns;
  }
  return [
    ...state.turns,
    {
      id: STREAMING_USER_ID,
      role: "user",
      text: state.partialUserText,
      isStreaming: true,
      wasInterrupted: false,
    },
  ];
}

/**
 * What the orb should show.
 *
 * Talking wins while audio is scheduled, thinking covers the gap between the caller
 * finishing and the first sound, and everything else is the agent listening.
 */
export function deriveAgentState(input: {
  readonly isLive: boolean;
  readonly isAwaitingAgent: boolean;
  readonly isPlaying: boolean;
}): AgentState {
  if (!input.isLive) {
    return "idle";
  }
  if (input.isPlaying) {
    return "talking";
  }
  return input.isAwaitingAgent ? "thinking" : "listening";
}
