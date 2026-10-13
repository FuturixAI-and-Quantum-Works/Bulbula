import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PlaybackTimeline } from "./playback-timeline";

describe("PlaybackTimeline", () => {
  it("starts the first piece a little ahead of now", () => {
    assert.equal(new PlaybackTimeline(0.05).schedule(10, 0.02), 10.05);
  });

  it("starts each piece where the last one ended", () => {
    const timeline = new PlaybackTimeline(0.05);
    const first = timeline.schedule(10, 0.02);
    const second = timeline.schedule(10.01, 0.02);
    assert.ok(Math.abs(second - (first + 0.02)) < 1e-9);
  });

  it("restarts from now plus the lead after an underrun", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.schedule(10, 0.02);
    assert.equal(timeline.schedule(12, 0.02), 12.05);
  });

  it("fires a mark only after the audio before it has played", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.schedule(10, 0.5);
    timeline.addMark("sentence-1");
    assert.deepEqual(timeline.takeDueMarks(10.4), []);
    assert.deepEqual(timeline.takeDueMarks(10.55), ["sentence-1"]);
    assert.deepEqual(timeline.takeDueMarks(11), []);
  });

  it("does not wait for audio scheduled after the mark", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.schedule(10, 0.5);
    timeline.addMark("a");
    timeline.schedule(10.1, 2);
    assert.deepEqual(timeline.takeDueMarks(10.6), ["a"]);
  });

  it("fires a mark at once when nothing is queued", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.addMark("empty");
    assert.deepEqual(timeline.takeDueMarks(10), ["empty"]);
  });

  it("returns marks in the order they arrived", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.schedule(10, 0.5);
    timeline.addMark("a");
    timeline.schedule(10, 0.5);
    timeline.addMark("b");
    assert.deepEqual(timeline.takeDueMarks(12), ["a", "b"]);
  });

  it("flushes every pending mark on clear and forgets the queued audio", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.schedule(10, 5);
    timeline.addMark("a");
    timeline.addMark("b");
    assert.deepEqual(timeline.clear(), ["a", "b"]);
    assert.deepEqual(timeline.takeDueMarks(100), []);
    assert.equal(timeline.isPlaying(10.1), false);
    assert.equal(timeline.schedule(10.1, 0.02), 10.15);
  });

  it("reports whether audio is still playing", () => {
    const timeline = new PlaybackTimeline(0.05);
    timeline.schedule(10, 0.5);
    assert.equal(timeline.isPlaying(10.2), true);
    assert.equal(timeline.isPlaying(10.6), false);
  });
});
