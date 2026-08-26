import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  callChargeKey,
  campaignCallKey,
  campaignRunKey,
  knowledgeIngestKey,
  recordingFetchKey,
  recordingStorageKey,
  scheduledCallKey,
  usageRollupKey,
  webhookDeliveryKey,
} from "./idempotency";

/**
 * Tests for idempotency key derivation.
 *
 * The rule these enforce is that a key is a pure function of the work and never of the
 * moment. A key containing `Date.now()` or a random value is unique per *attempt*, which
 * deduplicates nothing — so the tests below call each function twice and assert equality,
 * which is the one property that cannot be checked by reading the code with confidence.
 *
 * They also pin the *shape* of each key. These strings go into unique indexes, so a
 * change to one silently stops matching rows written by the previous deploy — a campaign
 * mid-flight would start double-dialling. Asserting the exact format makes that change
 * deliberate.
 */

const campaignId = "22222222-2222-2222-2222-222222222222";
const contactId = "44444444-4444-4444-4444-444444444444";
const callId = "33333333-3333-3333-3333-333333333333";
const workspaceId = "11111111-1111-1111-1111-111111111111";

describe("keys are pure functions of the work", () => {
  it("returns the same key for the same inputs, every time", () => {
    // Called repeatedly with a real clock ticking between calls. Anything reading the
    // time or a random source fails here.
    const calls = Array.from({ length: 5 }, () =>
      campaignCallKey({ campaignId, contactId, attemptNumber: 2 }),
    );
    assert.equal(new Set(calls).size, 1);
  });

  it("derives every key type deterministically", () => {
    const pairs: readonly (readonly [string, () => string])[] = [
      ["campaignCall", () => campaignCallKey({ campaignId, contactId, attemptNumber: 1 })],
      ["scheduledCall", () => scheduledCallKey({ callId, attemptNumber: 1 })],
      ["callCharge", () => callChargeKey(callId)],
      ["webhook", () => webhookDeliveryKey({ callId, event: "call.completed" })],
      ["usageRollup", () => usageRollupKey({ day: "2026-08-26" })],
      ["recordingFetch", () => recordingFetchKey(callId)],
      ["recordingStorage", () => recordingStorageKey({ workspaceId, callId })],
      ["knowledgeIngest", () => knowledgeIngestKey(contactId)],
      ["campaignRun", () => campaignRunKey(campaignId)],
    ];

    for (const [name, derive] of pairs) {
      assert.equal(derive(), derive(), `${name} is not deterministic`);
    }
  });
});

describe("campaignCallKey", () => {
  it("includes the attempt number, so a legitimate retry is a different call", () => {
    // The subtle one. Excluding the attempt would deduplicate a genuine retry into the
    // first attempt and make the campaign unable to retry anyone at all.
    const first = campaignCallKey({ campaignId, contactId, attemptNumber: 1 });
    const second = campaignCallKey({ campaignId, contactId, attemptNumber: 2 });
    assert.notEqual(first, second);
  });

  it("separates contacts within a campaign", () => {
    const a = campaignCallKey({ campaignId, contactId: "a", attemptNumber: 1 });
    const b = campaignCallKey({ campaignId, contactId: "b", attemptNumber: 1 });
    assert.notEqual(a, b);
  });

  it("separates campaigns that share a contact id", () => {
    const a = campaignCallKey({ campaignId: "c1", contactId, attemptNumber: 1 });
    const b = campaignCallKey({ campaignId: "c2", contactId, attemptNumber: 1 });
    assert.notEqual(a, b);
  });

  it("does not collide with a scheduled one-off call", () => {
    // Distinct prefixes, so a contact that exists in both a campaign and a manual
    // schedule cannot have one suppress the other.
    assert.notEqual(
      campaignCallKey({ campaignId, contactId: callId, attemptNumber: 1 }),
      scheduledCallKey({ callId, attemptNumber: 1 }),
    );
  });

  it("has a readable, prefixed shape", () => {
    // Readable rather than hashed, so a support ticket can be traced to a campaign,
    // contact, and attempt by eye. The columns are unbounded `text`, so brevity buys
    // nothing.
    assert.equal(
      campaignCallKey({ campaignId: "c1", contactId: "k1", attemptNumber: 3 }),
      "campaign-call:c1:k1:3",
    );
  });
});

describe("callChargeKey", () => {
  it("is keyed on the call alone, so a call cannot be charged twice", () => {
    // Deliberately without an attempt number: a retry is a separate `call` row with its
    // own id, so the call id is sufficient, and adding an attempt would let the same call
    // produce two ledger entries. A duplicated charge is a refund and an apology.
    assert.equal(callChargeKey(callId), callChargeKey(callId));
    assert.equal(callChargeKey(callId), `call-charge:${callId}`);
  });

  it("distinguishes different calls", () => {
    assert.notEqual(callChargeKey("call-a"), callChargeKey("call-b"));
  });
});

describe("webhookDeliveryKey", () => {
  it("separates events for the same call", () => {
    // One call legitimately produces several deliveries — `call.completed` when it ends
    // and `call.analyzed` once extraction finishes. Keying on the call alone would drop
    // the second.
    assert.notEqual(
      webhookDeliveryKey({ callId, event: "call.completed" }),
      webhookDeliveryKey({ callId, event: "call.analyzed" }),
    );
  });

  it("is stable across delivery attempts", () => {
    // The opposite choice from `campaignCallKey`, and for the opposite reason: a webhook
    // retry *is* the same delivery again, so the customer should recognise it as a
    // duplicate and discard it. This value is sent as `x-voxai-delivery-id`.
    const key = webhookDeliveryKey({ callId, event: "call.completed" });
    assert.equal(key, webhookDeliveryKey({ callId, event: "call.completed" }));
    assert.equal(key, `webhook:${callId}:call.completed`);
  });
});

describe("usageRollupKey", () => {
  it("keys on the day, so 288 ticks produce one job", () => {
    assert.equal(usageRollupKey({ day: "2026-08-26" }), "usage-rollup:2026-08-26");
  });

  it("separates days", () => {
    assert.notEqual(usageRollupKey({ day: "2026-08-26" }), usageRollupKey({ day: "2026-08-25" }));
  });

  it("scopes a manual backfill to one workspace without colliding with the global run", () => {
    const global = usageRollupKey({ day: "2026-08-26" });
    const scoped = usageRollupKey({ day: "2026-08-26", workspaceId });
    assert.notEqual(global, scoped);
    assert.equal(scoped, `usage-rollup:2026-08-26:${workspaceId}`);
  });

  it("treats an explicitly undefined workspace as the global run", () => {
    assert.equal(
      usageRollupKey({ day: "2026-08-26", workspaceId: undefined }),
      usageRollupKey({ day: "2026-08-26" }),
    );
  });
});

describe("recordingStorageKey", () => {
  it("is workspace-prefixed, so a bucket listing is scoped per tenant", () => {
    // Also what lets a lifecycle rule or a deletion request operate on one customer's
    // prefix.
    assert.equal(
      recordingStorageKey({ workspaceId, callId }),
      `recordings/${workspaceId}/${callId}.mp3`,
    );
  });

  it("defaults to mp3, which every carrier serves", () => {
    assert.match(recordingStorageKey({ workspaceId, callId }), /\.mp3$/);
  });

  it("honours an explicit extension", () => {
    // The extension is in the key so a CDN serving straight from the bucket infers the
    // right content type.
    assert.match(recordingStorageKey({ workspaceId, callId, extension: "wav" }), /\.wav$/);
  });

  it("is stable, so re-running the job overwrites rather than duplicates", () => {
    // A deterministic object key is what makes the upload itself idempotent: a re-run
    // replaces the object instead of accumulating `recording-1.mp3`, `recording-2.mp3`.
    assert.equal(
      recordingStorageKey({ workspaceId, callId }),
      recordingStorageKey({ workspaceId, callId }),
    );
  });

  it("separates tenants that somehow share a call id", () => {
    assert.notEqual(
      recordingStorageKey({ workspaceId: "w1", callId }),
      recordingStorageKey({ workspaceId: "w2", callId }),
    );
  });
});

describe("recordingFetchKey", () => {
  it("keys on the call rather than the URL", () => {
    // A provider can hand out a different URL for the same recording — some are signed
    // and expire — and keying on the URL would download it twice into two S3 objects.
    assert.equal(recordingFetchKey(callId), `recording:${callId}`);
  });
});

describe("campaignRunKey", () => {
  it("keys on the campaign alone", () => {
    // No attempt number, unlike the call keys: a campaign is one long walk over its
    // contacts and a second concurrent runner is never wanted, so two ticks noticing the
    // same due campaign must collapse to one job.
    assert.equal(campaignRunKey(campaignId), `campaign-run:${campaignId}`);
  });
});

describe("knowledgeIngestKey", () => {
  it("keys on the source, not the knowledge base", () => {
    // A base has many sources and each is ingested independently. Re-ingestion is made
    // safe by the handler's delete-then-insert transaction, not by this key.
    assert.equal(knowledgeIngestKey("source-1"), "kb-ingest:source-1");
    assert.notEqual(knowledgeIngestKey("source-1"), knowledgeIngestKey("source-2"));
  });
});
