import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentVoice } from "./agent-voice.js";

test("a new turn aborts the previous turn's signal and makes it stale", () => {
  const voice = new AgentVoice();
  const first = voice.beginTurn();
  assert.equal(first.isStale(), false);

  const second = voice.beginTurn();
  assert.equal(first.isStale(), true);
  assert.equal(first.signal.aborted, true);
  assert.equal(second.isStale(), false);
  assert.equal(second.signal.aborted, false);
});

test("abandoning a turn makes it stale before its signal aborts", () => {
  const voice = new AgentVoice();
  const turn = voice.beginTurn();
  let staleWhenAborted: boolean | null = null;
  turn.signal.addEventListener("abort", () => {
    staleWhenAborted = turn.isStale();
  });

  voice.abandonTurn();

  assert.equal(staleWhenAborted, true);
});

test("close aborts the current turn", async () => {
  const voice = new AgentVoice();
  const turn = voice.beginTurn();
  await voice.close();
  assert.equal(turn.signal.aborted, true);
});
