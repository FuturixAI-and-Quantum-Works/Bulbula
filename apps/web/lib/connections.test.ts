import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { providers, type ProviderKind } from "@voxai/core";
import {
  callNeeds,
  comingSoonItems,
  connectedFirst,
  connectionState,
  disconnectConsequence,
  entryMatchesFilter,
  jobsPhrase,
  joinNames,
  matchesQuery,
  missingLayerNotice,
  orderEntries,
  orderLayer,
  otherKindsServedBy,
  providerEntries,
  providerNote,
  usageSummary,
  type ConnectionItem,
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

describe("usageSummary with agent names", () => {
  const base = { kind: "llm", knowledgeBaseCount: 0, isConnected: true } as const;

  it("names the agents on a connected provider, and folds a long list into a count", () => {
    assert.equal(
      usageSummary({ ...base, agentCount: 2, agentNames: ["Clinic", "Reminders"] })?.text,
      "Used by Clinic and Reminders",
    );
    assert.equal(
      usageSummary({ ...base, agentCount: 4, agentNames: ["A", "B", "C", "D"] })?.text,
      "Used by A, B and 2 more",
    );
  });

  it("keeps a count for a provider that is not connected, and when names do not match", () => {
    assert.equal(
      usageSummary({ ...base, isConnected: false, agentCount: 3, agentNames: ["A", "B", "C"] })
        ?.text,
      "Needed by 3 agents",
    );
    assert.equal(
      usageSummary({ ...base, agentCount: 3, agentNames: ["A"] })?.text,
      "Used by 3 agents",
    );
  });
});

describe("joinNames", () => {
  it("reads as a list and folds past the limit", () => {
    assert.equal(joinNames([]), "");
    assert.equal(joinNames(["A"]), "A");
    assert.equal(joinNames(["A", "B"]), "A and B");
    assert.equal(joinNames(["A", "B", "C"]), "A, B and C");
    assert.equal(joinNames(["A", "B", "C", "D", "E"]), "A, B and 3 more");
  });
});

function needItem(kind: ProviderKind, name: string, isConnected: boolean, agentCount = 0) {
  return { kind, name, isConnected, agentCount };
}

function voiceItem(name: string, isConnected: boolean, agentCount: number) {
  return { kind: "tts" as const, name, isConnected, agentCount };
}

function registryProvider(kind: ProviderKind, id: string) {
  const provider = providers[kind].find((candidate) => candidate.id === id);
  assert.ok(provider !== undefined, `${kind}:${id} is in the registry`);
  return provider;
}

describe("callNeeds", () => {
  const item = needItem;

  it("says every job is covered when each has a provider", () => {
    const result = callNeeds([
      item("llm", "Anthropic", true),
      item("stt", "AssemblyAI", true),
      item("tts", "Sarvam", true),
      item("telephony", "Twilio", true),
    ]);
    assert.equal(result.isComplete, true);
    assert.equal(result.lead, "All 4 jobs are covered.");
    assert.equal(result.rest, "");
  });

  it("names a missing job and counts the agents it blocks", () => {
    const result = callNeeds([
      item("llm", "Anthropic", true),
      item("stt", "AssemblyAI", true),
      item("tts", "Sarvam", false, 3),
      item("tts", "ElevenLabs", false, 1),
      item("telephony", "Twilio", true),
    ]);
    assert.equal(result.lead, "3 of 4 jobs are covered.");
    assert.equal(
      result.rest,
      "Text to speech still needs a provider, so 4 agents can't speak yet.",
    );
    assert.deepEqual(result.needs.find((need) => need.kind === "tts")?.blockedAgents, 4);
  });

  it("does not claim blocked agents when none name a provider", () => {
    const result = callNeeds([item("tts", "Sarvam", false)]);
    assert.ok(result.rest.includes("Text to speech still needs a provider."));
  });
});

describe("missingLayerNotice", () => {
  const item = voiceItem;

  it("is null for a covered job and for a job a call does not need", () => {
    assert.equal(missingLayerNotice("tts", [item("Sarvam", true, 2)]), null);
    assert.equal(missingLayerNotice("search", []), null);
  });

  it("says how many agents are blocked and which providers they name, most first", () => {
    assert.deepEqual(
      missingLayerNotice("tts", [item("ElevenLabs", false, 1), item("Sarvam", false, 3)]),
      {
        title: "No voice is connected",
        body: "4 agents can't speak until you connect one. Sarvam and ElevenLabs are the two they already name.",
      },
    );
  });

  it("falls back to a plain instruction when no agent names a provider", () => {
    assert.equal(
      missingLayerNotice("tts", [item("Sarvam", false, 0)])?.body,
      "Connect one before an agent can speak.",
    );
  });
});

describe("providerNote", () => {
  const find = registryProvider;

  it("reads telephony capabilities from the registry flags", () => {
    assert.equal(providerNote(find("telephony", "twilio")), "Call transfer, keypad tones");
    assert.equal(providerNote(find("telephony", "exotel")), "Keypad tones, no call transfer");
  });

  it("says nothing for a provider with nothing to add", () => {
    assert.equal(providerNote(find("stt", "deepgram")), null);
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

function listItem(
  kind: ProviderKind,
  id: string,
  name: string,
  isConnected = false,
): ConnectionItem {
  return {
    kind,
    id,
    name,
    fields: [],
    docsUrl: null,
    isConnected,
    displayHint: null,
    verifiedAt: null,
    lastErrorMessage: null,
    isTestable: true,
    untestableReason: null,
    agentCount: 0,
    agentNames: [],
    note: null,
    knowledgeBaseCount: 0,
    alsoCovers: [],
    signIn: null,
  };
}

describe("providerEntries", () => {
  it("shows a provider once with every job its key does", () => {
    const entries = providerEntries([
      listItem("tts", "openai", "OpenAI"),
      listItem("llm", "openai", "OpenAI"),
      listItem("stt", "deepgram", "Deepgram"),
      listItem("stt", "openai", "OpenAI"),
    ]);
    assert.deepEqual(
      entries.map((entry) => [entry.id, entry.kinds]),
      [
        ["openai", ["llm", "stt", "tts"]],
        ["deepgram", ["stt"]],
      ],
    );
    assert.equal(entries[0]?.primary.kind, "llm");
  });

  it("names a provider by the words its product names share", () => {
    const [google] = providerEntries([
      listItem("llm", "google", "Google Gemini"),
      listItem("stt", "google", "Google Speech-to-Text"),
    ]);
    assert.equal(google?.name, "Google");
  });

  it("orders connected, then the starter set, then the rest, then optional jobs", () => {
    const ordered = orderEntries(
      providerEntries([
        listItem("calendar", "cal-com", "Cal.com"),
        listItem("llm", "anthropic", "Anthropic"),
        listItem("telephony", "twilio", "Twilio"),
        listItem("stt", "deepgram", "Deepgram", true),
      ]),
    );
    assert.deepEqual(
      ordered.map((entry) => entry.id),
      ["deepgram", "twilio", "anthropic", "cal-com"],
    );
  });

  it("filters to a job, or to the optional jobs", () => {
    const [openai, calendar] = providerEntries([
      listItem("llm", "openai", "OpenAI"),
      listItem("tts", "openai", "OpenAI"),
      listItem("calendar", "cal-com", "Cal.com"),
    ]);
    assert.ok(openai !== undefined && calendar !== undefined);
    assert.ok(entryMatchesFilter(openai, "tts"));
    assert.ok(!entryMatchesFilter(openai, "telephony"));
    assert.ok(entryMatchesFilter(calendar, "optional"));
    assert.ok(!entryMatchesFilter(openai, "optional"));
  });
});

describe("jobsPhrase", () => {
  it("says what one key covers", () => {
    assert.equal(jobsPhrase(["llm", "stt", "tts"]), "Model, listening and voice");
  });
});
