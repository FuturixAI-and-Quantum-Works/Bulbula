import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deriveAgentState,
  initialTranscript,
  reduceTranscript,
  visibleTurns,
  type TranscriptEvent,
} from "./transcript";

function run(events: readonly TranscriptEvent[]) {
  return events.reduce(reduceTranscript, initialTranscript);
}

const userTurn = (sequence: number, text: string): TranscriptEvent => ({
  type: "turn",
  turn: { sequence, role: "user", text, interrupted: false },
});
const agentTurn = (sequence: number, text: string): TranscriptEvent => ({
  type: "turn",
  turn: { sequence, role: "agent", text, interrupted: false },
});

describe("transcript", () => {
  it("shows the caller's words as a streaming bubble while they speak", () => {
    const state = run([
      { type: "user_speech", text: "book me" },
      { type: "user_speech", text: "book me a table" },
    ]);
    assert.deepEqual(visibleTurns(state, true), [
      {
        id: "user-speech",
        role: "user",
        text: "book me a table",
        isStreaming: true,
        wasInterrupted: false,
      },
    ]);
  });

  it("replaces the streaming bubble with the final user turn", () => {
    const state = run([
      { type: "user_speech", text: "book me a tab" },
      userTurn(0, "Book me a table."),
    ]);
    const turns = visibleTurns(state, true);
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.text, "Book me a table.");
    assert.equal(turns[0]?.isStreaming, false);
  });

  it("keeps the streaming bubble after earlier turns", () => {
    const state = run([
      userTurn(0, "Hi."),
      agentTurn(1, "Hello."),
      { type: "user_speech", text: "um" },
    ]);
    assert.deepEqual(
      visibleTurns(state, true).map((turn) => turn.role),
      ["user", "agent", "user"],
    );
  });

  it("drops the streaming bubble once the call is over", () => {
    const state = run([userTurn(0, "Hi."), { type: "user_speech", text: "and one more" }]);
    assert.deepEqual(
      visibleTurns(state, false).map((turn) => turn.text),
      ["Hi."],
    );
  });

  it("does not draw a bubble for empty speech", () => {
    assert.equal(visibleTurns(run([{ type: "user_speech", text: "  " }]), true).length, 0);
  });

  it("carries latency and interruption on a turn", () => {
    const latency = { transcriberMs: 200, llmMs: 300, synthesizerMs: 150, totalMs: 520 };
    const state = run([
      {
        type: "turn",
        turn: { sequence: 3, role: "agent", text: "Sure", interrupted: true, latency },
      },
    ]);
    assert.deepEqual(state.turns[0]?.latency, latency);
    assert.equal(state.turns[0]?.wasInterrupted, true);
  });

  it("replaces a turn the engine repeats instead of duplicating it", () => {
    const state = run([agentTurn(1, "Hel"), agentTurn(1, "Hello.")]);
    assert.deepEqual(
      state.turns.map((turn) => turn.text),
      ["Hello."],
    );
  });

  it("waits for the agent after a final user turn, until audio or an agent turn", () => {
    const waiting = run([userTurn(0, "Hi.")]);
    assert.equal(waiting.isAwaitingAgent, true);
    assert.equal(reduceTranscript(waiting, { type: "agent_audio" }).isAwaitingAgent, false);
    assert.equal(reduceTranscript(waiting, agentTurn(1, "Hello.")).isAwaitingAgent, false);
  });

  it("starts empty after a reset", () => {
    assert.deepEqual(run([userTurn(0, "Hi."), { type: "reset" }]), initialTranscript);
  });
});

describe("deriveAgentState", () => {
  it("is idle outside a live call", () => {
    assert.equal(
      deriveAgentState({ isLive: false, isAwaitingAgent: true, isPlaying: true }),
      "idle",
    );
  });

  it("is talking while audio plays, even if still waiting", () => {
    assert.equal(
      deriveAgentState({ isLive: true, isAwaitingAgent: true, isPlaying: true }),
      "talking",
    );
  });

  it("is thinking between the caller finishing and the first sound", () => {
    assert.equal(
      deriveAgentState({ isLive: true, isAwaitingAgent: true, isPlaying: false }),
      "thinking",
    );
  });

  it("is listening otherwise", () => {
    assert.equal(
      deriveAgentState({ isLive: true, isAwaitingAgent: false, isPlaying: false }),
      "listening",
    );
  });
});
