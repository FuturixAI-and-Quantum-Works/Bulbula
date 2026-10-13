import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countSources,
  knowledgeBaseState,
  summarizeKnowledgeBase,
  type SourceCounts,
} from "./knowledge-status";

const counts = (ready: number, waiting: number, failed: number): SourceCounts => ({
  ready,
  waiting,
  failed,
});

describe("knowledgeBaseState", () => {
  it("is empty with no sources", () => {
    assert.equal(knowledgeBaseState(counts(0, 0, 0)), "empty");
  });

  it("is waiting while any source is pending or processing, even beside failures", () => {
    assert.equal(knowledgeBaseState(counts(0, 1, 0)), "waiting");
    assert.equal(knowledgeBaseState(counts(2, 1, 1)), "waiting");
  });

  it("is partial when some sources failed and some are ready", () => {
    assert.equal(knowledgeBaseState(counts(2, 0, 1)), "partial");
  });

  it("is failed only when nothing is ready", () => {
    assert.equal(knowledgeBaseState(counts(0, 0, 2)), "failed");
  });

  it("is ready when every source is indexed", () => {
    assert.equal(knowledgeBaseState(counts(3, 0, 0)), "ready");
  });
});

describe("countSources", () => {
  it("groups pending, processing and unknown statuses as waiting", () => {
    assert.deepEqual(countSources(["ready", "pending", "processing", "failed", "queued"]), {
      ready: 1,
      waiting: 3,
      failed: 1,
    });
  });
});

describe("summarizeKnowledgeBase", () => {
  it("reads plainly for each shape", () => {
    assert.equal(summarizeKnowledgeBase(counts(0, 0, 0), 0), "No sources yet");
    assert.equal(summarizeKnowledgeBase(counts(3, 0, 0), 68), "3 sources · 68 passages");
    assert.equal(summarizeKnowledgeBase(counts(1, 0, 1), 4), "1 of 2 sources failed to index");
    assert.equal(summarizeKnowledgeBase(counts(0, 1, 0), 0), "1 source · not indexed yet");
  });
});
