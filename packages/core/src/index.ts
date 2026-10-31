/**
 * Shared domain contracts.
 *
 * Imported by the dashboard, the voice engine, and the background worker, so
 * nothing here may touch a Node API, a browser API, React, or the database. A
 * schema that only one of the three needs still belongs here if it describes
 * something that crosses between them, which is most of it.
 */

export {
  type AppError,
  type ErrorCode,
  type Err,
  type Ok,
  type Result,
  appError,
  err,
  errorCodes,
  httpStatusForError,
  isOk,
  ok,
  tryCatch,
  unwrapOrThrow,
} from "./result";

export {
  type AudioEncoding,
  type AudioProfile,
  type CredentialField,
  type KnowledgeProvider,
  type KnowledgeProviderId,
  type LlmProvider,
  type LlmProviderId,
  type Provider,
  type ProviderId,
  type ProviderKind,
  type SttProvider,
  type SttProviderId,
  type TelephonyProvider,
  type TelephonyProviderId,
  type TtsProvider,
  type TtsProviderId,
  type RunnableKnowledgeProviderId,
  type RunnableLlmProviderId,
  type RunnableProviderIds,
  type RunnableSearchProviderId,
  type RunnableCalendarProviderId,
  type CalendarProvider,
  type CalendarProviderId,
  type SearchProvider,
  type SearchProviderId,
  type RunnableSttProviderId,
  type RunnableTelephonyProviderId,
  type RunnableTtsProviderId,
  allProviders,
  audioEncodings,
  audioEncodingSchema,
  audioProfileFor,
  exotelWebhookSecretMinLength,
  findProvider,
  isRunnable,
  knowledgeProviderIdSchema,
  knowledgeProviders,
  llmProviderIdSchema,
  llmProviders,
  modelIdSchema,
  providerKinds,
  providerKindSchema,
  providers,
  calendarProviderIdSchema,
  calendarProviders,
  searchProviderIdSchema,
  searchProviders,
  sttProviderIdSchema,
  sttProviders,
  telephonyProviderIdSchema,
  telephonyProviders,
  ttsProviderIdSchema,
  ttsProviders,
} from "./provider-registry";

/**
 * Knowledge base embedding settings. Shared because the dashboard validates and saves
 * them, the worker embeds with them, and both must agree on what forces a re-index.
 */
export {
  type EmbeddingChangePlan,
  type EmbeddingConfig,
  DEFAULT_EMBEDDING_BASE_URL,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_STORAGE_DIMENSIONS,
  embeddingConfigSchema,
  embeddingsEndpoint,
  planEmbeddingChange,
  requiresReembedding,
  toStorageVector,
} from "./embedding";

/**
 * Where a knowledge base stores its indexed text. Shared because the dashboard writes it
 * when a base is created and the worker routes ingestion by it.
 */
export {
  type ExternalKnowledgeBackend,
  type KnowledgeBackend,
  type KnowledgeBackendColumns,
  type KnowledgeBackendId,
  cloudflareNameSchema,
  externalKnowledgeBackendIds,
  knowledgeBackendColumns,
  knowledgeBackendIds,
  knowledgeBackendSchema,
  knowledgeScope,
  parseKnowledgeBackend,
} from "./knowledge-backend";

export {
  type AgentConfig,
  type CallGuardrails,
  type ConversationConfig,
  type LanguageTag,
  type LlmConfig,
  type ReasoningEffort,
  type SynthesizerConfig,
  type TranscriberConfig,
  agentConfigSchema,
  calendarConfigSchema,
  calendarScheduleSchema,
  defaultCalendarSchedule,
  isMcpToolAllowed,
  mcpToolChoiceSchema,
  type CalendarConfig,
  type CalendarSchedule,
  type McpToolChoice,
  callGuardrailsSchema,
  conversationConfigSchema,
  defaultAgentConfig,
  languageTagSchema,
  llmConfigSchema,
  reasoningEfforts,
  reasoningEffortSchema,
  runnableAgentConfigSchema,
  synthesizerConfigSchema,
  transcriberConfigSchema,
  verbositySchema,
} from "./agent-config";

/** Agent callability. Shared because the engine refuses a call by the same rule the dashboard uses to refuse a campaign. */
export {
  type AgentCallability,
  type AgentLifecycleState,
  agentCallability,
  isBindableAgent,
} from "./agent-lifecycle";

/**
 * The background job contract. Shared because the worker parses and runs jobs that the
 * scheduler, the worker itself and the dashboard all produce, and every producer must
 * build the payload and the deduplication key the consumer expects.
 */
export {
  type Job,
  type JobKind,
  type JobPayload,
  callAnalyzeKey,
  callAnalyzePayloadSchema,
  callPlaceKey,
  callPlacePayloadSchema,
  scheduledCallIdempotencyKey,
  campaignRunKey,
  campaignRunPayloadSchema,
  defaultAttempts,
  jobKinds,
  jobKindSchema,
  jobSchema,
  knowledgeIngestKey,
  knowledgeIngestPayloadSchema,
  knowledgeRemoveKey,
  knowledgeRemovePayloadSchema,
  parseJob,
  recordingFetchKey,
  recordingFetchPayloadSchema,
  usageRollupKey,
  usageRollupPayloadSchema,
  webhookDeliverPayloadSchema,
} from "./job";

export {
  type CallDirection,
  type CallFilter,
  type CallRecord,
  type CallStatus,
  type EngineCallRequest,
  type EngineCallResponse,
  type HangupReason,
  type MicroDollars,
  type PlaceCallRequest,
  type TelephonyMetadata,
  callDirections,
  callDirectionSchema,
  callFilterSchema,
  callRecordSchema,
  callStatuses,
  callStatusSchema,
  e164Schema,
  engineCallRequestSchema,
  engineCallResponseSchema,
  formatMicroDollars,
  hangupReasons,
  hangupReasonSchema,
  isTerminalStatus,
  placeCallRequestSchema,
  scheduledCallStatuses,
  scheduledCallStatusSchema,
  type ScheduledCallStatus,
  retryableCallStatuses,
  telephonyMetadataSchema,
  terminalCallStatuses,
} from "./call";

export {
  type EngineWebCallRequest,
  type EngineWebCallResponse,
  type LiveCallEvent,
  type WebClientFrame,
  type WebServerFrame,
  engineErrorBodySchema,
  engineWebCallRequestSchema,
  engineWebCallResponseSchema,
  liveCallEventSchema,
  webClientFrameSchema,
  webServerFrameSchema,
} from "./web-call";

export {
  type CampaignBrief,
  type CampaignContactInput,
  type CampaignOutcome,
  type CampaignProgress,
  type CampaignStatus,
  type CollectField,
  type CollectFieldType,
  type ContactStatus,
  type CreateCampaign,
  type RetryConfig,
  briefNeedsAnalysis,
  campaignBriefSchema,
  campaignContactInputSchema,
  campaignOutcomeSchema,
  campaignProgressSchema,
  campaignStatuses,
  campaignStatusSchema,
  collectFieldSchema,
  collectFieldTypes,
  contactStatuses,
  contactStatusSchema,
  createCampaignSchema,
  emptyCampaignBrief,
  retryConfigSchema,
} from "./campaign";

/**
 * What a call used and what it cost at the workspace's rates. Shared because the engine
 * measures the usage and the dashboard prices it.
 */
export {
  type CallCost,
  type CallUsage,
  type CostLine,
  type ProviderRate,
  type RateKind,
  callUsageSchema,
  costOfCall,
  providerRateSchema,
  rateKinds,
  rateKindUnits,
} from "./call-cost";

/**
 * A wall-clock time in a named zone as an instant, and back. Shared because the dashboard
 * schedules calls in the workspace's zone and a calendar lays out a clinic's hours in its own.
 */
export { utcToZonedLocal, zonedLocalToUtc } from "./zoned-time";

/**
 * Filling `{name}` placeholders in a welcome message or prompt. Shared because the engine
 * fills the line when a call connects and the dashboard previews it before the call is placed.
 */
export { fillVariables } from "./variables";

/**
 * Checking a model's reading of a finished campaign call against the campaign's brief.
 * Shared because the worker stores what it returns and the dashboard formats it.
 */
export {
  type CallAnalysis,
  coerceCollectedValue,
  extractJsonObject,
  parseAnalysisReply,
} from "./call-analysis";

/**
 * Parsing an uploaded contact list. Shared because the dashboard's upload form and
 * the REST API must accept and reject exactly the same rows — a parser in the web
 * app would mean an API that takes a list the UI refuses, or the reverse.
 */
export {
  type ContactListError,
  type ContactListResult,
  type ContactProblemGroup,
  type ParsedContactList,
  type RejectedContactRow,
  CONTACT_CSV_TEMPLATE,
  MAX_CONTACT_ROWS,
  groupContactProblems,
  parseContactCsv,
} from "./contact-csv";

/**
 * The calling window. Shared rather than owned by the worker, because three
 * runtimes need the same answer: the worker gates a call on it, the scheduler
 * pushes retries past it, and the dashboard has to *explain* a wait it causes. A
 * second copy in the web app could disagree with the one that gates the call, and
 * the disagreement would surface as a UI stating the wrong hour.
 */
export {
  type CallingWindow,
  contactTimezone,
  formatWindowHour,
  isValidTimezone,
  isWithinCallingWindow,
  mayCallNow,
  millisecondsUntilWindowOpens,
  resolveCallingWindow,
} from "./calling-window";

export {
  type IvrConfig,
  type IvrOption,
  type IvrStep,
  type IvrStepKind,
  ivrConfigSchema,
  ivrOptionSchema,
  ivrStepKinds,
  ivrStepKindSchema,
  ivrStepSchema,
} from "./ivr";

export {
  type ConversationMetrics,
  type ToolInvocation,
  type TranscriptTurn,
  type TurnLatency,
  type TurnRole,
  conversationMetricsSchema,
  toolInvocationSchema,
  transcriptTurnSchema,
  turnLatencySchema,
  turnRoles,
  turnRoleSchema,
} from "./transcript";

export {
  type BuiltinTool,
  type BuiltinToolKind,
  type HttpBinding,
  type HttpTool,
  type JsonValue,
  type Tool,
  type TransferConfig,
  builtinToolKinds,
  builtinToolKindSchema,
  builtinToolSchema,
  endCallToolDefinition,
  httpBindingSchema,
  httpMethods,
  httpMethodSchema,
  httpToolSchema,
  jsonSchemaObjectSchema,
  jsonValueSchema,
  switchLanguageToolDefinition,
  toolSchema,
  transferCallToolDefinition,
  transferConfigSchema,
  transferModes,
  webSearchToolDefinition,
  checkAvailabilityToolDefinition,
  bookAppointmentToolDefinition,
} from "./tool";

export {
  type McpServerAuth,
  type McpTool,
  mcpServerAuthSchema,
  mcpServerUrlSchema,
  mcpToolListSchema,
  mcpToolSchema,
} from "./mcp";
export {
  directoryKeyValue,
  directoryServerUrl,
  mcpDirectory,
  mcpDirectoryCategories,
  type McpDirectoryCategory,
  type McpDirectoryEntry,
  type McpDirectoryId,
} from "./mcp-directory";
