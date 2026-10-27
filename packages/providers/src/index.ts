/**
 * Provider adapters: the boundary between Bulbula and the nine external services a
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

/**
 * Fetching URLs a tenant chose.
 *
 * Separate from `providerFetch`, which talks to fixed provider hosts (or a model server
 * the workspace deliberately points at its own network). A knowledge source, a webhook
 * endpoint, a recording URL or an agent's HTTP tool is a URL someone else picked, so it
 * goes through a fetch that refuses private, loopback and cloud-metadata addresses.
 */
export {
  guardedFetch,
  type GuardedRequest,
  type GuardedResponse,
  type OutboundPolicy,
  type ResolveHost,
} from "./outbound/guarded-fetch";
export { isBlockedAddress } from "./outbound/blocked-addresses";

/**
 * Credential health checks.
 *
 * Separate from the adapters because a probe is not part of a call: it is a free,
 * read-only request whose only job is to make a provider authenticate us, so the
 * settings page can say whether a stored key still works. See `verify.ts` for why
 * every probe keeps the credential in a header rather than a query parameter.
 */
export {
  canVerify,
  notConnectedError,
  verifyCredentials,
  verificationUnavailableReason,
  type VerificationOutcome,
} from "./verify";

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
  CarrierNumber,
  MediaEvent,
  MediaSession,
  PlaceCallParams,
  PlacedCall,
  RecordingAuthorization,
  TelephonyAdapter,
  TelephonyWebhook,
  WebhookRouting,
} from "./telephony/types";

/**
 * Audio format translation.
 *
 * Exported because the engine needs the same μ-law and resampling helpers on the
 * telephony path, and a second implementation would be a second place for the
 * encoding to go silently wrong.
 */
export {
  base64ToBytes,
  bytesPerSample,
  bytesToBase64,
  convertAudio,
  durationMsForBytes,
  frameToBytes,
  linear16ToMulaw,
  mulawToLinear16,
  resampleLinear16,
} from "./audio";

export { openEventStream, schemaError, sseLines, streamStatusError, SSE_DONE } from "./sse";

/**
 * The adapter registries.
 *
 * Each is a partial map over the provider catalogue in `@voxai/core`: it holds only
 * the providers with a working adapter. A provider the catalogue lists but nothing
 * here implements resolves to `undefined`, so the caller reports it as unsupported
 * rather than failing a live call.
 */
export { transcriberAdapters, transcriberFor, type ImplementedSttProviderId } from "./stt/registry";

export { llmAdapters, llmFor, type ImplementedLlmProviderId } from "./llm/registry";
export { isReasoningModel } from "./llm/openai";

export { synthesizerAdapters, synthesizerFor, type ImplementedTtsProviderId } from "./tts/registry";

export {
  implementedTelephonyAdapters,
  telephonyAdapters,
  telephonyFor,
  type ImplementedTelephonyProviderId,
} from "./telephony/registry";

/**
 * Hosted knowledge stores, for a knowledge base whose backend is not the built-in
 * pgvector store. `knowledgeStoreFor` takes the base's parsed backend and returns its
 * store with the backend's settings applied.
 */
export {
  knowledgeStoreAdapters,
  knowledgeStoreFor,
  type KnowledgeStore,
} from "./knowledge/registry";

export type { KnowledgeDocument, KnowledgePassage, KnowledgeStoreAdapter } from "./knowledge/types";

/** Booking calendars, for an agent checking free times and booking mid-call. */
export { calendarAdapters, calendarFor } from "./calendar/registry";
export type {
  CalendarAdapter,
  CalendarAttendee,
  CalendarBooking,
  CalendarEventType,
} from "./calendar/types";

/** Signing a workspace in to Google, so its agents can book into Google Calendar. */
export {
  GOOGLE_CALENDAR_PROVIDER_ID,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  type GoogleClient,
  type GoogleGrant,
} from "./calendar/google-oauth";

/** Web search, for an agent looking something up mid-call. */
export { webSearchAdapters, webSearchFor } from "./search/registry";
export type { WebSearchAdapter, WebSearchResult } from "./search/types";

/** MCP servers, whose tools an agent may call mid-call. */
export {
  guardedMcpTransport,
  MCP_PROTOCOL_VERSION,
  openMcpSession,
  type CallOptions as McpCallOptions,
  type McpHttpRequest,
  type McpHttpResponse,
  type McpSession,
  type McpToolResult,
  type McpTransport,
} from "./mcp/client";
export {
  authorizationUrl,
  bearerChallenge,
  discoverMcpAuthorization,
  exchangeCode,
  guardedOAuthHttp,
  isGrantRevoked,
  oauthRefresher,
  oauthState,
  pkcePair,
  refreshTokens,
  registerClient,
  secretAuthMethod,
  type McpAuthDiscovery,
  type McpAuthorization,
  type OAuthClient,
  type OAuthGrant,
  type OAuthHttp,
  type OAuthHttpRequest,
  type OAuthHttpResponse,
  type OAuthTokens,
  type PkcePair,
} from "./mcp/oauth";

export {
  engineOrigin,
  matchMediaStreamPath,
  matchOutboundAnswerPath,
  matchTelephonyWebhookPath,
  matchXmlTransferPath,
  mediaStreamUrl,
  outboundAnswerUrl,
  plivoTransferPath,
  telephonyWebhookUrl,
  type OutboundAnswerRoute,
  type TelephonyWebhookKind,
  type TelephonyWebhookRoute,
} from "./telephony/routes";

/**
 * The telephony adapters themselves.
 *
 * Named exports as well as the registry because the engine's webhook routes reach for one
 * adapter directly: an inbound webhook arrives before any call record exists, so there is
 * no stored provider id to look up yet.
 */
export { exotelAdapter } from "./telephony/exotel";
export { vonageAdapter } from "./telephony/vonage";
export { plivoAdapter, plivoTransferXml } from "./telephony/plivo";
export { vobizAdapter } from "./telephony/vobiz";
export { telnyxAdapter } from "./telephony/telnyx";
export { twilioAdapter } from "./telephony/twilio";
export { webAdapter } from "./telephony/web";
