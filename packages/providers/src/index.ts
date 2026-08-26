/**
 * Provider adapters: the boundary between VoxAI and the nine external services a
 * call touches.
 *
 * Everything below an adapter is provider-specific wire protocol. Everything above
 * one works in the types declared here, so the engine's conversation loop contains
 * no `if (provider === "twilio")` branch. Adding a provider is a new file plus a
 * registry entry, never a change to the engine.
 *
 * Read `types.ts` before writing an adapter. It explains why the streaming
 * interfaces are async iterables rather than callbacks, and why mid-stream failures
 * are events rather than exceptions — both are load-bearing decisions rather than
 * style preferences.
 */

export {
  missingCredential,
  providerFetch,
  providerFetchJson,
  requireCredential,
  socketMessages,
  socketOpen,
  type ProviderRequest,
} from "./http";

export type {
  AudioChunk,
  Credentials,
  LlmAdapter,
  LlmEvent,
  LlmMessage,
  LlmToolCall,
  LlmToolDefinition,
  LlmUsage,
  SynthesisEvent,
  SynthesizerAdapter,
  SynthesizerSession,
  TranscriberAdapter,
  TranscriberSession,
  TranscriptEvent,
  Voice,
} from "./types";

export type {
  AvailableNumber,
  MediaEvent,
  MediaSession,
  PlaceCallParams,
  PlacedCall,
  TelephonyAdapter,
  TelephonyWebhook,
} from "./telephony/types";
