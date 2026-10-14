import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { providerKinds, type ProviderKind } from "@voxai/core";
import {
  comingSoonItems,
  connectedFirst,
  connectionState,
  disconnectConsequence,
  layerCoverage,
  matchesQuery,
  orderLayer,
  otherKindsServedBy,
  usageSummary,
} from "./connections";

describe("connectionState", () => {
  const base = { isConnected: true, verifiedAt: null, lastErrorMessage: null };

  it("names the four states apart", () => {
    assert.equal(connectionState({ ...base, isConnected: false }).key, "not-connected");
    assert.equal(connectionState(base).key, "untested");
    assert.equal(connectionState({ ...base, verifiedAt: new Date() }).key, "verified");
    assert.equal(connectionState({ ...base, lastErrorMessage: "401" }).key, "failed");
  });

  it("lets a failure win over an old tick", () => {
    const state = connectionState({ ...base, verifiedAt: new Date(), lastErrorMessage: "401" });
    assert.equal(state.key, "failed");
  });
});

describe("connectedFirst", () => {
  it("floats connected items up and keeps catalogue order inside each half", () => {
    const items = [
      { id: "a", isConnected: false },
      { id: "b", isConnected: true },
      { id: "c", isConnected: false },
      { id: "d", isConnected: true },
    ];
    assert.deepEqual(
      connectedFirst(items).map((item) => item.id),
      ["b", "d", "a", "c"],
    );
  });
});

describe("orderLayer", () => {
  it("puts the custom endpoint right after the connected rows", () => {
    const items = [
      { id: "openai", isConnected: false },
      { id: "groq", isConnected: true },
      { id: "anthropic", isConnected: false },
      { id: "custom", isConnected: false },
    ];
    assert.deepEqual(
      orderLayer(items).map((item) => item.id),
      ["groq", "custom", "openai", "anthropic"],
    );
  });
});

describe("matchesQuery", () => {
  const deepgram = { kind: "stt", id: "deepgram", name: "Deepgram" } as const;

  it("matches by name, id, layer word and kind", () => {
    assert.equal(matchesQuery(deepgram, "deep"), true);
    assert.equal(matchesQuery(deepgram, "speech"), true);
    assert.equal(matchesQuery(deepgram, "stt"), true);
    assert.equal(matchesQuery(deepgram, "voice"), false);
  });

  it("requires every word, and treats blank as everything", () => {
    assert.equal(matchesQuery(deepgram, "deep speech"), true);
    assert.equal(matchesQuery(deepgram, "deep telephony"), false);
    assert.equal(matchesQuery(deepgram, "   "), true);
  });
});

describe("usageSummary", () => {
  const llm = { kind: "llm", knowledgeBaseCount: 0 } as const;
  const store = { kind: "knowledge", agentCount: 0 } as const;

  it("counts agents on a connected provider", () => {
    const summary = usageSummary({ ...llm, isConnected: true, agentCount: 3 });
    assert.deepEqual(summary, { text: "Used by 3 agents", isWarning: false });
  });

  it("warns when agents need a provider that is not connected", () => {
    const summary = usageSummary({ ...llm, isConnected: false, agentCount: 1 });
    assert.deepEqual(summary, { text: "Needed by 1 agent", isWarning: true });
  });

  it("says a connected provider is idle, and stays quiet for an unused unconnected one", () => {
    assert.equal(
      usageSummary({ ...llm, isConnected: true, agentCount: 0 })?.text,
      "Not used by any agent yet",
    );
    assert.equal(usageSummary({ ...llm, isConnected: false, agentCount: 0 }), null);
  });

  it("counts the knowledge bases a store holds instead of agents", () => {
    assert.deepEqual(usageSummary({ ...store, isConnected: true, knowledgeBaseCount: 2 }), {
      text: "2 knowledge bases stored here",
      isWarning: false,
    });
    assert.deepEqual(usageSummary({ ...store, isConnected: false, knowledgeBaseCount: 1 }), {
      text: "1 knowledge base stored here",
      isWarning: true,
    });
    assert.equal(
      usageSummary({ ...store, isConnected: true, knowledgeBaseCount: 0 })?.text,
      "No knowledge base stored here yet",
    );
    assert.equal(usageSummary({ ...store, isConnected: false, knowledgeBaseCount: 0 }), null);
  });
});

/** One connected provider per layer named, none elsewhere. */
function connectedIn(...kinds: readonly ProviderKind[]) {
  return providerKinds.map((kind) => ({ kind, isConnected: kinds.includes(kind) }));
}

describe("layerCoverage", () => {
  it("counts a workspace with no hosted knowledge store as complete", () => {
    const coverage = layerCoverage(connectedIn("llm", "stt", "tts", "telephony"));
    assert.equal(coverage.isComplete, true);
    assert.equal(coverage.readyCount, 4);
    assert.equal(coverage.requiredCount, 4);
  });

  it("still lists the knowledge layer, with its own count", () => {
    const coverage = layerCoverage(connectedIn("llm", "stt", "tts", "telephony", "knowledge"));
    const knowledge = coverage.layers.find((entry) => entry.layer.kind === "knowledge");
    assert.equal(knowledge?.connectedCount, 1);
    assert.equal(coverage.isComplete, true);
  });

  it("is incomplete while a call layer is missing, whatever knowledge says", () => {
    const coverage = layerCoverage(connectedIn("llm", "stt", "tts", "knowledge"));
    assert.equal(coverage.isComplete, false);
    assert.equal(coverage.readyCount, 3);
  });
});

describe("disconnectConsequence", () => {
  it("names the agents that stop working", () => {
    assert.equal(
      disconnectConsequence({ kind: "llm", agentCount: 1, knowledgeBaseCount: 0 }),
      "the agent using it will stop working until it is reconnected",
    );
    assert.equal(
      disconnectConsequence({ kind: "llm", agentCount: 2, knowledgeBaseCount: 0 }),
      "the agents using it will stop working until it is reconnected",
    );
  });

  it("names the knowledge bases kept in a store, not agents", () => {
    assert.equal(
      disconnectConsequence({ kind: "knowledge", agentCount: 0, knowledgeBaseCount: 2 }),
      "pages cannot be added to or removed from the knowledge bases stored here until you reconnect",
    );
    assert.equal(
      disconnectConsequence({ kind: "knowledge", agentCount: 0, knowledgeBaseCount: 1 }),
      "pages cannot be added to or removed from the knowledge base stored here until you reconnect",
    );
  });

  it("says nothing when nothing depends on it", () => {
    assert.equal(
      disconnectConsequence({ kind: "tts", agentCount: 0, knowledgeBaseCount: 3 }),
      null,
    );
    assert.equal(
      disconnectConsequence({ kind: "knowledge", agentCount: 0, knowledgeBaseCount: 0 }),
      null,
    );
  });
});

describe("catalogue helpers", () => {
  it("knows OpenAI serves three layers and Twilio one", () => {
    assert.deepEqual(otherKindsServedBy("llm", "openai").toSorted(), ["stt", "tts"]);
    assert.deepEqual(otherKindsServedBy("telephony", "twilio"), []);
  });

  it("lists only providers without an adapter as coming soon", () => {
    const ids = new Set(comingSoonItems().map((item) => item.id));
    assert.ok(ids.has("polly"));
    assert.ok(!ids.has("groq"));
  });
});
