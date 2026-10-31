import assert from "node:assert/strict";
import { test } from "node:test";
import { speechActivity } from "./speech-activity";

test("a call with no turns and no length draws nothing", () => {
  assert.deepEqual(speechActivity([], 0), { peaks: [], lanes: [], hasSpeech: false });
});

test("the strip is colored by who was speaking and short where nobody was", () => {
  const activity = speechActivity(
    [
      { role: "agent", startMs: 0, endMs: 30_000 },
      { role: "user", startMs: 60_000, endMs: 90_000 },
    ],
    120,
  );

  assert.equal(activity.hasSpeech, true);
  assert.equal(activity.peaks.length, 120);
  // Slots are one second each: the agent holds the first thirty, the caller 60 to 90.
  assert.equal(activity.lanes[10], 0);
  assert.equal(activity.lanes[70], 1);
  assert.ok((activity.peaks[10] ?? 0) > (activity.peaks[45] ?? 1));
  // A pause is grey and short, so it never borrows the agent's color.
  assert.equal(activity.lanes[45], 1);
});

test("system and tool turns are not speech", () => {
  const activity = speechActivity(
    [
      { role: "system", startMs: 0, endMs: 10_000 },
      { role: "tool", startMs: 10_000, endMs: 20_000 },
    ],
    60,
  );
  assert.equal(activity.hasSpeech, false);
});
