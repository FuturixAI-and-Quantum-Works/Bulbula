import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  campaignRunKey,
  defaultAttempts,
  jobKinds,
  knowledgeIngestKey,
  knowledgeRemoveKey,
  parseJob,
} from "./job";

const workspaceId = "6f1c2b3a-4d5e-4f60-8a71-9b8c7d6e5f40";
const knowledgeBaseId = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
const sourceId = "11111111-2222-4333-8444-555555555555";

describe("parseJob", () => {
  it("parses a knowledge ingest with every field", () => {
    const job = parseJob("knowledge.ingest", { workspaceId, knowledgeBaseId, sourceId });
    assert.equal(job?.kind, "knowledge.ingest");
  });

  it("refuses a knowledge ingest without a source", () => {
    assert.equal(parseJob("knowledge.ingest", { workspaceId, knowledgeBaseId }), null);
  });

  it("parses a knowledge removal, which carries the base and the source", () => {
    const job = parseJob("knowledge.remove", { workspaceId, knowledgeBaseId, sourceId });
    assert.equal(job?.kind, "knowledge.remove");
    assert.equal(parseJob("knowledge.remove", { workspaceId, sourceId }), null);
  });

  it("refuses an unknown kind", () => {
    assert.equal(parseJob("nope", { workspaceId, knowledgeBaseId, sourceId }), null);
  });
});

describe("defaultAttempts", () => {
  it("allows at least one attempt for every kind", () => {
    for (const kind of jobKinds) {
      assert.ok(defaultAttempts[kind] > 0, kind);
    }
  });
});

describe("queue keys", () => {
  // Locked, because changing one would let a deployed scheduler and a new producer
  // enqueue the same work twice.
  it("keeps the knowledge ingest and campaign run strings", () => {
    assert.equal(knowledgeIngestKey("s"), "kb-ingest:s");
    assert.equal(knowledgeRemoveKey("s"), "kb-remove:s");
    assert.equal(campaignRunKey("c"), "campaign-run:c");
  });
});
