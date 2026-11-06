import { defaultAgentConfig } from "@voxai/core";
import type { AgentDraft } from "../../../components/agent-builder/draft";
import type { TestCallSession } from "../../../components/agent-builder/test-call";
import type {
  AgentVersionSummary,
  KnowledgeBaseOption,
  McpServerOption,
  PhoneNumberOption,
  ToolOption,
} from "../../../lib/agent-queries";

/**
 * Development only: the stand-in agent, its workspace and a call in progress, for the editor
 * preview. Plain data, so the preview component is only the wiring.
 */

export const AGENT_ID = "preview-agent";

// UUIDs, because the config schema the stand-in save parses with requires them.
const TOOL_BOOK_ID = "a4c8e1d0-7b32-4f65-8e19-3d0b5a6c1e01";
const KB_TREATMENTS_ID = "e7d20b63-9f14-4a58-b6c2-1a8d3f5e9c02";

export const SAVED_DRAFT: AgentDraft = {
  name: "Front desk",
  description: "Answers the clinic's phone and books visits.",
  systemPrompt:
    "You are Asha, the front desk at Lotus Dental. Greet callers, answer questions about opening hours and treatments, and book {visit_type} appointments for {caller_name}. Keep replies to a sentence or two.",
  changeNote: "",
  config: {
    ...defaultAgentConfig,
    llm: { ...defaultAgentConfig.llm, temperature: 0.6 },
    synthesizer: {
      ...defaultAgentConfig.synthesizer,
      voiceId: "sample-asha",
      voiceName: "Asha",
      voiceGender: "female",
    },
    conversation: {
      ...defaultAgentConfig.conversation,
      welcomeMessage: "Namaste, this is Asha from Lotus Dental. How can I help you today?",
      transfer: {
        mode: "warm",
        destination: "+918047112233",
        callerMessage: "One moment, I am putting you through.",
      },
    },
    toolIds: [TOOL_BOOK_ID],
    knowledgeBaseIds: [KB_TREATMENTS_ID],
  },
};

/** A draft with nothing chosen, as a first visit to a new agent. */
export const NEW_DRAFT: AgentDraft = {
  name: "Untitled agent",
  description: "",
  systemPrompt: "",
  changeNote: "",
  config: defaultAgentConfig,
};

export const TOOLS: readonly ToolOption[] = [
  {
    id: TOOL_BOOK_ID,
    name: "book_visit",
    description: "Books a visit slot in the clinic's own system.",
    kind: "http",
    enabled: true,
  },
  {
    id: "5b1d7c52-3a0e-4c4f-9a53-0f7a1c2b9d02",
    name: "lookup_patient",
    description: "Finds a patient by phone number.",
    kind: "http",
    enabled: false,
  },
];

export const KNOWLEDGE_BASES: readonly KnowledgeBaseOption[] = [
  {
    id: KB_TREATMENTS_ID,
    name: "Treatment guide",
    description: "Fees and what each costs.",
    status: "ready",
  },
  {
    id: "8c3e2f19-6d47-4b8a-a1c0-2e5f7d9b4a03",
    name: "Clinic timings",
    description: null,
    status: "processing",
  },
];

export const MCP_SERVERS: readonly McpServerOption[] = [
  {
    id: "2f6a9d84-1c5b-4e7a-8d30-9b4c1e6a7f04",
    name: "Google Sheets",
    toolNames: ["append_row", "read_range"],
    tools: [
      { name: "append_row", description: "Adds a row to a sheet." },
      { name: "read_range", description: "Reads a range of cells." },
    ],
    lastErrorMessage: null,
  },
];

export const NUMBERS: readonly PhoneNumberOption[] = [
  {
    id: "num-1",
    e164: "+918047112233",
    label: "Clinic line",
    inboundAgentId: AGENT_ID,
    inboundAgentName: "Front desk",
  },
  { id: "num-2", e164: "+918047112299", label: null, inboundAgentId: null, inboundAgentName: null },
  {
    id: "num-3",
    e164: "+918047112300",
    label: "Billing",
    inboundAgentId: "other",
    inboundAgentName: "Billing",
  },
];

export const CONNECTED = ["deepgram", "openai", "elevenlabs", "sarvam", "twilio", "exa"] as const;

export const FIRST_VERSIONS: readonly AgentVersionSummary[] = [
  { version: 2, changeNote: "Shortened the greeting", createdAt: new Date("2026-11-05T09:30:00Z") },
  { version: 1, changeNote: null, createdAt: new Date("2026-11-03T14:05:00Z") },
];

/** What version 1 said, so Restore has something earlier to bring back. */
export const VERSION_ONE: AgentDraft = {
  ...SAVED_DRAFT,
  systemPrompt: "You are Asha. Answer questions about the clinic.",
  config: {
    ...SAVED_DRAFT.config,
    conversation: {
      ...SAVED_DRAFT.config.conversation,
      welcomeMessage: "Hello, thank you for calling Lotus Dental. How may I help you?",
    },
  },
};

/** A call that has been going for a few turns, for the panel's live view. */
export const LIVE_CALL: TestCallSession = {
  availability: { status: "available" },
  phase: "live",
  call: { phase: "live", isMuted: false },
  agentState: "talking",
  level: 0.5,
  microphoneLevel: 0.1,
  microphone: undefined,
  turns: [
    {
      id: "t1",
      role: "agent",
      text: "Namaste, this is Asha from Lotus Dental. How can I help you today?",
      isStreaming: false,
      wasInterrupted: false,
      latency: { totalMs: 820, transcriberMs: 210, llmMs: 380, synthesizerMs: 230 },
    },
    {
      id: "t2",
      role: "user",
      text: "Hi, I would like to book a cleaning for Thursday.",
      isStreaming: false,
      wasInterrupted: false,
    },
    {
      id: "t3",
      role: "agent",
      text: "Of course. Thursday has a free slot at ten and another at four. Which suits you?",
      isStreaming: true,
      wasInterrupted: false,
    },
  ],
  isMuted: false,
  start: () => {},
  end: () => {},
  toggleMute: () => {},
};
