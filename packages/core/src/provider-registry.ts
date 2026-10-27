import { z } from "zod";

/**
 * The catalogue of providers Bulbula can talk to.
 *
 * This is data, not a set of hand-written unions. Every type below is derived
 * from these objects, so adding a provider or a model is a one-line edit that
 * the compiler then propagates into the agent config schema, the credential
 * form, and the API validation. Keeping a parallel union in sync by hand is how
 * a provider ends up selectable in the UI and rejected by the API.
 *
 * Model lists are a starting point rather than a constraint. Providers ship new
 * models weekly, so `model` is validated as a non-empty string and these lists
 * drive what the UI offers.
 */

// ---------------------------------------------------------------- credentials

/**
 * One field a provider needs before we can call it.
 *
 * `secret` marks a value that must never be echoed back after being stored. The
 * API returns a masked placeholder for those, which is why it has to be declared
 * here rather than inferred from the field name.
 */
export type CredentialField = {
  readonly key: string;
  readonly label: string;
  readonly secret: boolean;
  /** Shown under the input. Say where to find the value, not what it is. */
  readonly hint?: string;
  /** Whether the provider works without it. */
  readonly optional?: boolean;
  /**
   * Whether the value spans several lines, such as a PEM private key. A single-line
   * input drops the line breaks, so these need a multi-line control.
   */
  readonly multiline?: boolean;
  /**
   * The shortest value accepted, for a secret the user invents rather than copies from
   * a provider. Enforced when the credential is saved and again by the adapter.
   */
  readonly minLength?: number;
};

const apiKeyField = {
  key: "apiKey",
  label: "API key",
  secret: true,
} as const satisfies CredentialField;

// ------------------------------------------------------------------- audio

/**
 * Wire format for a telephony leg.
 *
 * This is not cosmetic. Twilio streams 8kHz μ-law and Plivo streams 8kHz
 * linear16, so the transcoding path differs per provider, and getting it wrong
 * produces audio that is technically flowing and completely unintelligible. The
 * engine reads these values rather than branching on the provider name.
 */
export const audioEncodings = ["mulaw", "linear16"] as const;
export type AudioEncoding = (typeof audioEncodings)[number];

export type AudioProfile = {
  readonly encoding: AudioEncoding;
  readonly sampleRate: 8000 | 16000 | 24000;
};

// ------------------------------------------------------------ provider kinds

export const providerKinds = [
  "stt",
  "llm",
  "tts",
  "telephony",
  "knowledge",
  "search",
  "calendar",
] as const;
export type ProviderKind = (typeof providerKinds)[number];

type ProviderBase = {
  readonly id: string;
  readonly name: string;
  readonly credentials: readonly CredentialField[];
  /** Link to the page where a user gets their key. */
  readonly docsUrl?: string;
  /**
   * Whether `@voxai/providers` has an adapter for it, so a call can actually run.
   *
   * The catalogue lists providers before their adapters exist, and offering one of
   * those lets a user connect it, see it verified, and then fail every call. Each
   * adapter map in `@voxai/providers` is typed as a record over exactly the runnable
   * ids, so flipping this flag without adding the adapter, or the reverse, fails
   * the typecheck.
   */
  readonly runnable: boolean;
  /**
   * Connected by signing in with the provider rather than by pasting a key, as Google
   * Calendar is. Its `credentials` are then empty: the stored fields are written by the
   * sign-in, never typed, so the Connections page shows a sign-in button instead of a form.
   */
  readonly signIn?: "google";
};

// ------------------------------------------------------------------- speech

export type SttProvider = ProviderBase & {
  readonly kind: "stt";
  readonly models: readonly string[];
  /** Whether the provider streams partial results, which real-time voice needs. */
  readonly streaming: boolean;
  /**
   * Whether the provider can detect the spoken language itself, rather than
   * needing to be told. Drives whether the UI offers a language picker.
   */
  readonly autoDetectLanguage: boolean;
};

export const sttProviders = [
  {
    kind: "stt",
    id: "deepgram",
    name: "Deepgram",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    docsUrl: "https://console.deepgram.com",
    models: [
      // Nova 3 is the default: lowest word error rate of the set on telephony
      // audio, and it accepts keyterm prompting, which matters when an agent has
      // to recognise product names.
      "nova-3",
      "nova-3-medical",
      "nova-2",
      // The domain-tuned Nova 2 variants. Worth choosing over plain nova-2 when
      // the call matches the domain, since they are trained on that audio.
      "nova-2-phonecall",
      "nova-2-conversationalai",
      "nova-2-meeting",
      "nova-2-medical",
      "nova-2-finance",
      "nova-2-drivethru",
      "nova-2-automotive",
      "nova-2-voicemail",
      // Flux models expose their own end-of-turn scoring, which the engine can
      // use instead of a fixed silence timeout.
      "flux-general-en",
      "flux-general-multi",
    ],
  },
  {
    kind: "stt",
    id: "google",
    name: "Google Speech-to-Text",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [
      {
        key: "serviceAccountJson",
        label: "Service account JSON",
        secret: true,
        hint: "The full JSON key file for a service account with the Speech-to-Text role.",
      },
      { key: "projectId", label: "Project ID", secret: false },
    ],
    docsUrl: "https://console.cloud.google.com/apis/library/speech.googleapis.com",
    // Speech-to-Text v2 names. The adapter still accepts v1's `latest_long` and
    // `latest_short` for configs saved before the switch.
    models: ["telephony", "long", "short", "chirp_3", "chirp_2"],
  },
  {
    kind: "stt",
    id: "gemini",
    name: "Gemini",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    docsUrl: "https://aistudio.google.com/apikey",
    // Gemini transcribes through its live multimodal endpoint rather than a
    // dedicated speech API, so the "model" here is a Gemini model.
    models: ["gemini-2.5-flash", "gemini-3.5-flash", "gemini-3.6-flash"],
  },
  {
    kind: "stt",
    id: "openai",
    name: "OpenAI",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    docsUrl: "https://platform.openai.com/api-keys",
    // Models that work with the Realtime API's server VAD. `gpt-realtime-whisper`
    // and `gpt-live-transcribe` need client-side turn detection, which the adapter
    // does not do, so they are left out rather than offered and refused.
    models: ["gpt-4o-transcribe", "gpt-4o-mini-transcribe", "whisper-1"],
  },
  {
    kind: "stt",
    id: "elevenlabs",
    name: "ElevenLabs Scribe",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    docsUrl: "https://elevenlabs.io/app/settings/api-keys",
    models: ["scribe_v2_realtime"],
  },
  {
    kind: "stt",
    id: "assembly",
    name: "AssemblyAI",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    docsUrl: "https://www.assemblyai.com/app/api-keys",
    // The Universal-Streaming models first: they are the ones tuned for voice-agent
    // latency and the ones that honour the end-of-turn threshold.
    models: [
      "universal-streaming-english",
      "universal-streaming-multilingual",
      "universal-3-6-pro",
    ],
  },
  {
    kind: "stt",
    // Not plain `azure`, which would share a credential row with Azure OpenAI.
    id: "azure-speech",
    name: "Azure Speech",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [
      apiKeyField,
      { key: "region", label: "Region", secret: false, hint: "For example westeurope." },
    ],
    models: ["azure-standard"],
  },
  {
    kind: "stt",
    id: "sarvam",
    name: "Sarvam",
    runnable: true,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    docsUrl: "https://dashboard.sarvam.ai",
    // Indian-language specialist. Worth offering separately from the general
    // providers because it materially outperforms them on Indic speech.
    models: ["saaras:v3-realtime", "saaras:v4"],
  },
  {
    kind: "stt",
    id: "smallest",
    name: "Smallest",
    runnable: true,
    streaming: true,
    autoDetectLanguage: false,
    credentials: [apiKeyField],
    docsUrl: "https://app.smallest.ai",
    // `pulse` is multilingual. `pulse-2` is English-only and detects the end of a
    // turn itself.
    models: ["pulse", "pulse-2"],
  },
  {
    kind: "stt",
    id: "gladia",
    name: "Gladia",
    runnable: false,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    models: ["solaria-1"],
  },
  {
    kind: "stt",
    id: "soniox",
    name: "Soniox",
    runnable: false,
    streaming: true,
    autoDetectLanguage: true,
    credentials: [apiKeyField],
    models: ["stt-rt-v5"],
  },
] as const satisfies readonly SttProvider[];

export type SttProviderId = (typeof sttProviders)[number]["id"];

// ---------------------------------------------------------------------- llm

export type LlmProvider = ProviderBase & {
  readonly kind: "llm";
  /**
   * Suggestions, not a constraint. Empty for a provider whose model ids only the
   * user knows, such as a self-hosted server or an Azure deployment, where the
   * builder asks for the id as text instead.
   */
  readonly models: readonly string[];
  /** How the builder asks for a model id that has no suggestions. */
  readonly modelPrompt?: {
    readonly label: string;
    readonly placeholder: string;
    readonly hint: string;
  };
  /** Whether the provider supports function calling, which agent tools require. */
  readonly tools: boolean;
};

export const llmProviders = [
  {
    kind: "llm",
    id: "openai",
    name: "OpenAI",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://platform.openai.com/api-keys",
    models: ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.5", "gpt-4.1", "gpt-4.1-mini", "gpt-4o-mini"],
  },
  {
    kind: "llm",
    id: "anthropic",
    name: "Anthropic",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://console.anthropic.com/settings/keys",
    models: ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5-20251001"],
  },
  {
    kind: "llm",
    id: "google",
    name: "Google Gemini",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://aistudio.google.com/apikey",
    models: ["gemini-3.6-flash", "gemini-3.5-flash", "gemini-2.5-flash", "gemini-2.5-pro"],
  },
  {
    kind: "llm",
    // Not plain `azure`: Azure Speech is a different resource with a different key,
    // and credentials are stored one row per provider id.
    id: "azure-openai",
    name: "Azure OpenAI",
    runnable: true,
    tools: true,
    credentials: [
      apiKeyField,
      {
        key: "endpoint",
        label: "Endpoint",
        secret: false,
        hint: "Your resource's endpoint, such as https://your-resource.openai.azure.com.",
      },
    ],
    docsUrl: "https://ai.azure.com",
    // The deployment is chosen per agent rather than stored with the key, because one
    // resource usually hosts several deployments and each agent may want a different one.
    models: [],
    modelPrompt: {
      label: "Deployment name",
      placeholder: "gpt-4-1-mini",
      hint: "The name you gave the deployment in Azure, which is not always the model name.",
    },
  },
  {
    kind: "llm",
    id: "groq",
    name: "Groq",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://console.groq.com/keys",
    // Chosen for latency rather than capability: useful when time to first token
    // matters more than reasoning depth.
    models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ],
  },
  {
    kind: "llm",
    id: "openrouter",
    name: "OpenRouter",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://openrouter.ai/keys",
    models: ["anthropic/claude-sonnet-5", "openai/gpt-4.1", "google/gemini-2.5-flash"],
  },
  {
    kind: "llm",
    id: "deepseek",
    name: "DeepSeek",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://platform.deepseek.com/api_keys",
    models: ["deepseek-flash", "deepseek-v4-pro"],
  },
  {
    kind: "llm",
    id: "sarvam",
    name: "Sarvam",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://dashboard.sarvam.ai",
    models: ["sarvam-105b", "sarvam-105b-conversations"],
  },
  {
    kind: "llm",
    id: "together",
    name: "Together AI",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://api.together.ai/settings/api-keys",
    models: ["Qwen/Qwen3.5-9B", "moonshotai/Kimi-K3", "zai-org/GLM-5.3"],
  },
  {
    kind: "llm",
    id: "fireworks",
    name: "Fireworks AI",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://fireworks.ai/account/api-keys",
    models: [
      "accounts/fireworks/models/gpt-oss-120b",
      "accounts/fireworks/models/glm-5p3",
      "accounts/fireworks/models/minimax-m3",
    ],
  },
  {
    kind: "llm",
    id: "cerebras",
    name: "Cerebras",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://cloud.cerebras.ai",
    models: ["gpt-oss-120b", "qwen-3.8-27b"],
  },
  {
    kind: "llm",
    id: "xai",
    name: "xAI",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://console.x.ai",
    models: ["grok-4.7", "grok-4.6", "grok-4.20-0309-non-reasoning"],
  },
  {
    kind: "llm",
    id: "mistral",
    name: "Mistral",
    runnable: true,
    tools: true,
    credentials: [apiKeyField],
    docsUrl: "https://console.mistral.ai/api-keys",
    models: [
      "mistral-small-latest",
      "mistral-medium-latest",
      "mistral-large-latest",
      "ministral-8b-latest",
    ],
  },
  {
    kind: "llm",
    id: "custom",
    name: "OpenAI-compatible endpoint",
    runnable: true,
    tools: true,
    credentials: [
      {
        key: "baseUrl",
        label: "Base URL",
        secret: false,
        hint: "Up to and including /v1. Ollama is http://localhost:11434/v1, LM Studio http://localhost:1234/v1, vLLM http://localhost:8000/v1.",
      },
      {
        ...apiKeyField,
        hint: "Only if your server asks for one. A local Ollama or LM Studio does not.",
        optional: true,
      },
    ],
    models: [],
    modelPrompt: {
      label: "Model",
      placeholder: "llama3.2",
      hint: "The model id exactly as your server lists it at /models.",
    },
  },
] as const satisfies readonly LlmProvider[];

export type LlmProviderId = (typeof llmProviders)[number]["id"];

// ---------------------------------------------------------------------- tts

export type TtsProvider = ProviderBase & {
  readonly kind: "tts";
  readonly models: readonly string[];
  /**
   * Whether audio streams as it is generated. Without this an agent cannot start
   * speaking until the whole sentence is synthesised, which adds most of a second
   * to every turn.
   */
  readonly streaming: boolean;
  /** Whether the provider exposes a per-voice speaking rate. */
  readonly speedControl: boolean;
  /** Whether the provider supports uploading a cloned voice. */
  readonly voiceCloning: boolean;
};

export const ttsProviders = [
  {
    kind: "tts",
    id: "elevenlabs",
    name: "ElevenLabs",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: true,
    credentials: [apiKeyField],
    docsUrl: "https://elevenlabs.io/app/settings/api-keys",
    models: ["eleven_turbo_v2_5", "eleven_flash_v2_5", "eleven_multilingual_v2"],
  },
  {
    kind: "tts",
    id: "cartesia",
    name: "Cartesia",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: true,
    credentials: [apiKeyField],
    docsUrl: "https://play.cartesia.ai/keys",
    models: ["sonic-3", "sonic-2", "sonic-english"],
  },
  {
    kind: "tts",
    id: "deepgram",
    name: "Deepgram Aura",
    runnable: true,
    streaming: true,
    speedControl: false,
    voiceCloning: false,
    credentials: [apiKeyField],
    docsUrl: "https://console.deepgram.com",
    models: ["aura-2", "aura"],
  },
  {
    kind: "tts",
    id: "openai",
    name: "OpenAI",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: false,
    credentials: [apiKeyField],
    models: ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"],
  },
  {
    kind: "tts",
    id: "google",
    name: "Google Text-to-Speech",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: false,
    credentials: [
      {
        key: "serviceAccountJson",
        label: "Service account JSON",
        secret: true,
        hint: "A service account with the Text-to-Speech role.",
      },
    ],
    // Only Chirp 3 HD voices support streaming synthesis.
    models: ["chirp-3-hd"],
  },
  {
    kind: "tts",
    id: "azure-speech",
    name: "Azure Speech",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: false,
    credentials: [apiKeyField, { key: "region", label: "Region", secret: false }],
    models: ["neural"],
  },
  {
    kind: "tts",
    id: "polly",
    name: "Amazon Polly",
    runnable: false,
    streaming: true,
    speedControl: true,
    voiceCloning: false,
    credentials: [
      { key: "accessKeyId", label: "Access key ID", secret: false },
      { key: "secretAccessKey", label: "Secret access key", secret: true },
      { key: "region", label: "Region", secret: false },
    ],
    models: ["generative", "neural", "standard"],
  },
  {
    kind: "tts",
    id: "rime",
    name: "Rime",
    runnable: false,
    streaming: true,
    speedControl: true,
    voiceCloning: false,
    credentials: [apiKeyField],
    models: ["arcana", "mistv2"],
  },
  {
    kind: "tts",
    id: "sarvam",
    name: "Sarvam",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: false,
    credentials: [apiKeyField],
    docsUrl: "https://dashboard.sarvam.ai",
    models: ["bulbul:v3", "bulbul:v4-flash", "bulbul:v2"],
  },
  {
    kind: "tts",
    id: "smallest",
    name: "Smallest",
    runnable: true,
    streaming: true,
    speedControl: true,
    voiceCloning: true,
    credentials: [apiKeyField],
    docsUrl: "https://app.smallest.ai",
    models: ["lightning_v3.1_pro", "lightning_v3.1"],
  },
] as const satisfies readonly TtsProvider[];

export type TtsProviderId = (typeof ttsProviders)[number]["id"];

// ---------------------------------------------------------------- telephony

export type TelephonyProvider = ProviderBase & {
  readonly kind: "telephony";
  /** The wire format this provider's media stream uses. */
  readonly audio: AudioProfile;
  /** Whether the provider can transfer a live call to another number. */
  readonly callTransfer: boolean;
  /** Whether the provider reports keypad presses on the media stream. */
  readonly dtmf: boolean;
};

/** The shortest Exotel webhook secret accepted. Shared with the adapter, which checks it too. */
export const exotelWebhookSecretMinLength = 32;

export const telephonyProviders = [
  {
    kind: "telephony",
    id: "twilio",
    name: "Twilio",
    runnable: true,
    // The only provider in this set that streams μ-law. Everything else is
    // linear16, and the engine picks its transcode path from this field.
    audio: { encoding: "mulaw", sampleRate: 8000 },
    callTransfer: true,
    dtmf: true,
    credentials: [
      { key: "accountSid", label: "Account SID", secret: false },
      { key: "authToken", label: "Auth token", secret: true },
    ],
    docsUrl: "https://console.twilio.com",
  },
  {
    kind: "telephony",
    id: "plivo",
    name: "Plivo",
    runnable: true,
    audio: { encoding: "linear16", sampleRate: 8000 },
    callTransfer: true,
    dtmf: true,
    credentials: [
      { key: "authId", label: "Auth ID", secret: false },
      { key: "authToken", label: "Auth token", secret: true },
    ],
    docsUrl: "https://console.plivo.com",
  },
  {
    kind: "telephony",
    id: "vobiz",
    name: "Vobiz",
    runnable: true,
    // Plivo's stream protocol, asked for the same 8kHz linear16.
    audio: { encoding: "linear16", sampleRate: 8000 },
    callTransfer: true,
    dtmf: true,
    credentials: [
      {
        key: "authId",
        label: "Auth ID",
        secret: false,
        hint: "Starts with MA_. In the Vobiz console under API Credentials.",
      },
      { key: "authToken", label: "Auth token", secret: true },
    ],
    docsUrl: "https://console.vobiz.ai",
  },
  {
    kind: "telephony",
    id: "exotel",
    name: "Exotel",
    runnable: true,
    // The Voicebot applet streams raw 16-bit little-endian PCM at 8kHz by default.
    audio: { encoding: "linear16", sampleRate: 8000 },
    // Exotel documents no API for redirecting a live call, so there is nothing to
    // transfer with.
    callTransfer: false,
    dtmf: true,
    credentials: [
      { key: "accountSid", label: "Account SID", secret: false },
      { key: "apiKey", label: "API key", secret: true },
      { key: "apiToken", label: "API token", secret: true },
      {
        key: "subdomain",
        label: "API subdomain",
        secret: false,
        hint: "api.in.exotel.com for the Mumbai cluster, api.exotel.com for Singapore. Shown under API Settings in the Exotel dashboard.",
      },
      {
        // Exotel signs nothing it sends, so a shared secret in the callback URL is
        // the only way to tell its requests from anyone else's. Required for that
        // reason: without it no Exotel webhook can be trusted. At least 32 characters,
        // because it is the whole of the authentication and the user picks it.
        key: "webhookSecret",
        label: "Webhook secret",
        secret: true,
        minLength: exotelWebhookSecretMinLength,
        hint: "A random string of at least 32 characters. Add it to your Voicebot applet URL as ?secret=…. It travels in the URL, so it can appear in access logs; rotate it if those are shared.",
      },
    ],
    docsUrl: "https://my.exotel.com",
  },
  {
    kind: "telephony",
    id: "vonage",
    name: "Vonage",
    runnable: true,
    // The websocket endpoint is asked for 16kHz linear PCM, the rate Vonage recommends.
    audio: { encoding: "linear16", sampleRate: 16000 },
    callTransfer: true,
    dtmf: true,
    credentials: [
      {
        key: "applicationId",
        label: "Application ID",
        secret: false,
        hint: "The Voice application in the Vonage dashboard, under Applications.",
      },
      {
        // Vonage authenticates Voice API requests with a JWT the application signs
        // itself, so the private key is the credential rather than an API secret.
        key: "privateKey",
        label: "Private key",
        secret: true,
        multiline: true,
        hint: "The full contents of the private.key file downloaded when the application was created, including the BEGIN and END lines.",
      },
      {
        // Webhooks are signed with this rather than with the private key.
        key: "signatureSecret",
        label: "Signature secret",
        secret: true,
        hint: "In the Vonage dashboard under API Settings, then Signature secret.",
      },
    ],
    docsUrl: "https://dashboard.nexmo.com",
  },
  {
    kind: "telephony",
    id: "telnyx",
    name: "Telnyx",
    runnable: true,
    audio: { encoding: "linear16", sampleRate: 8000 },
    callTransfer: true,
    dtmf: true,
    credentials: [
      apiKeyField,
      { key: "connectionId", label: "Connection ID", secret: false },
      {
        // Telnyx signs its webhooks with Ed25519 rather than an HMAC of the API
        // key, so verification needs this public key and cannot derive it from
        // anything else here. Required, because every Telnyx webhook is verified,
        // outbound status updates included: without it inbound calls are never
        // answered and outbound calls get no status updates. Not secret: it is a
        // public key, and marking it so would hide it from the user after saving,
        // making a mistyped value impossible to spot.
        key: "publicKey",
        label: "Webhook public key",
        secret: false,
        hint: "In the Telnyx portal under Keys & Credentials, then Public Key.",
      },
    ],
    docsUrl: "https://portal.telnyx.com",
  },
  {
    kind: "telephony",
    id: "sip",
    name: "SIP trunk",
    runnable: false,
    // Bring-your-own-carrier. μ-law because that is what almost every SIP trunk
    // negotiates on a PSTN leg.
    audio: { encoding: "mulaw", sampleRate: 8000 },
    callTransfer: true,
    dtmf: true,
    credentials: [
      { key: "sipUri", label: "SIP URI", secret: false },
      { key: "username", label: "Username", secret: false },
      { key: "password", label: "Password", secret: true },
      { key: "realm", label: "Realm", secret: false, optional: true },
    ],
  },
  {
    kind: "telephony",
    id: "web",
    name: "Browser call",
    runnable: true,
    // No telephony leg at all: audio comes straight from the browser, so it runs
    // at 16kHz and skips the 8kHz downsample the PSTN forces on everything else.
    audio: { encoding: "linear16", sampleRate: 16000 },
    callTransfer: false,
    dtmf: false,
    // Nothing to authenticate: the caller is an authenticated user of our own app.
    credentials: [],
  },
] as const satisfies readonly TelephonyProvider[];

export type TelephonyProviderId = (typeof telephonyProviders)[number]["id"];

// ---------------------------------------------------------------- knowledge

/**
 * A hosted service that stores a knowledge base's documents and answers searches over
 * them, in place of the built-in pgvector store. Bulbula still fetches and extracts each
 * source; the service indexes the text. `KnowledgeBackend` in `knowledge-backend.ts`
 * is where a base records which one it uses.
 */
export type KnowledgeProvider = ProviderBase & { readonly kind: "knowledge" };

export const knowledgeProviders = [
  {
    kind: "knowledge",
    id: "cloudflare-ai-search",
    name: "Cloudflare AI Search",
    runnable: true,
    credentials: [
      {
        key: "accountId",
        label: "Account ID",
        secret: false,
        hint: "In the Cloudflare dashboard, on your account's home page under Account details.",
      },
      {
        key: "apiToken",
        label: "API token",
        secret: true,
        hint: "An account API token with the AI Search Edit and AI Search Run permissions.",
      },
    ],
    docsUrl: "https://dash.cloudflare.com/?to=/:account/ai/ai-search",
  },
  {
    kind: "knowledge",
    id: "supermemory",
    name: "Supermemory",
    runnable: true,
    credentials: [apiKeyField],
    docsUrl: "https://console.supermemory.ai",
  },
  {
    kind: "knowledge",
    id: "mem0",
    name: "Mem0",
    runnable: true,
    credentials: [apiKeyField],
    docsUrl: "https://app.mem0.ai/dashboard/api-keys",
  },
] as const satisfies readonly KnowledgeProvider[];

export type KnowledgeProviderId = (typeof knowledgeProviders)[number]["id"];

// ------------------------------------------------------------------- search

/**
 * A web search API an agent can look things up with mid-call, when its config turns
 * `webSearch` on. One per workspace is enough: the agent does not choose between them.
 */
export type SearchProvider = ProviderBase & { readonly kind: "search" };

export const searchProviders = [
  {
    kind: "search",
    id: "exa",
    name: "Exa",
    runnable: true,
    credentials: [apiKeyField],
    docsUrl: "https://dashboard.exa.ai/api-keys",
  },
] as const satisfies readonly SearchProvider[];

export type SearchProviderId = (typeof searchProviders)[number]["id"];

// ----------------------------------------------------------------- calendar

/**
 * A booking calendar an agent can check free times in and book appointments into
 * mid-call, when its config names one. The agent books into one event type, chosen in
 * its Tools tab.
 */
export type CalendarProvider = ProviderBase & { readonly kind: "calendar" };

export const calendarProviders = [
  {
    kind: "calendar",
    id: "cal-com",
    name: "Cal.com",
    runnable: true,
    credentials: [
      {
        key: "apiKey",
        label: "API key",
        secret: true,
        hint: "In Cal.com under Settings, Developer, API keys. It starts with cal_.",
      },
    ],
    docsUrl: "https://app.cal.com/settings/developer/api-keys",
  },
  {
    kind: "calendar",
    id: "calendly",
    name: "Calendly",
    runnable: true,
    credentials: [
      {
        key: "apiKey",
        label: "Personal access token",
        secret: true,
        hint: "In Calendly under Integrations, API and webhooks. Booking needs a paid Calendly plan.",
      },
    ],
    docsUrl: "https://calendly.com/integrations/api_webhooks",
  },
  {
    kind: "calendar",
    id: "google-calendar",
    name: "Google Calendar",
    runnable: true,
    signIn: "google",
    credentials: [],
    docsUrl: "https://calendar.google.com",
  },
] as const satisfies readonly CalendarProvider[];

export type CalendarProviderId = (typeof calendarProviders)[number]["id"];

// ------------------------------------------------------------------ lookups

export type Provider =
  | SttProvider
  | LlmProvider
  | TtsProvider
  | TelephonyProvider
  | KnowledgeProvider
  | SearchProvider
  | CalendarProvider;

/** Every provider, keyed by kind then id, for a single lookup from config. */
export const providers = {
  stt: sttProviders,
  llm: llmProviders,
  tts: ttsProviders,
  telephony: telephonyProviders,
  knowledge: knowledgeProviders,
  search: searchProviders,
  calendar: calendarProviders,
} satisfies Record<ProviderKind, readonly Provider[]>;

/** Every provider id in one flat list, for a settings page that lists all of them. */
export const allProviders: readonly Provider[] = [
  ...sttProviders,
  ...llmProviders,
  ...ttsProviders,
  ...telephonyProviders,
  ...knowledgeProviders,
  ...searchProviders,
  ...calendarProviders,
];

/**
 * Finds a provider by kind and id.
 *
 * Returns undefined rather than throwing, because the id often comes from a
 * stored agent config that may reference a provider we have since removed, and
 * that has to surface as a validation error rather than a crash.
 */
export function findProvider(kind: ProviderKind, id: string): Provider | undefined {
  return providers[kind].find((provider) => provider.id === id);
}

/** Whether a call can run on this provider today. False for an id the catalogue lacks. */
export function isRunnable(kind: ProviderKind, id: string): boolean {
  return findProvider(kind, id)?.runnable === true;
}

type RunnableIdOf<T extends readonly Provider[]> = Extract<T[number], { runnable: true }>["id"];

export type RunnableSttProviderId = RunnableIdOf<typeof sttProviders>;
export type RunnableLlmProviderId = RunnableIdOf<typeof llmProviders>;
export type RunnableTtsProviderId = RunnableIdOf<typeof ttsProviders>;
export type RunnableTelephonyProviderId = RunnableIdOf<typeof telephonyProviders>;
export type RunnableKnowledgeProviderId = RunnableIdOf<typeof knowledgeProviders>;
export type RunnableSearchProviderId = RunnableIdOf<typeof searchProviders>;
export type RunnableCalendarProviderId = RunnableIdOf<typeof calendarProviders>;

/** Every provider id in the catalogue, of any kind. */
export type ProviderId =
  | SttProviderId
  | LlmProviderId
  | TtsProviderId
  | TelephonyProviderId
  | KnowledgeProviderId
  | SearchProviderId
  | CalendarProviderId;

/** The runnable ids of each kind, for a table keyed by kind and then by id. */
export type RunnableProviderIds = {
  readonly stt: RunnableSttProviderId;
  readonly llm: RunnableLlmProviderId;
  readonly tts: RunnableTtsProviderId;
  readonly telephony: RunnableTelephonyProviderId;
  readonly knowledge: RunnableKnowledgeProviderId;
  readonly search: RunnableSearchProviderId;
  readonly calendar: RunnableCalendarProviderId;
};

/**
 * The audio profile for a telephony provider.
 *
 * The engine calls this on every call setup, so it is a lookup rather than a
 * scan, and it falls back to the most common profile rather than failing: an
 * unknown provider id means a config problem, not a reason to drop the call.
 */
export function audioProfileFor(id: string): AudioProfile {
  const provider = telephonyProviders.find((candidate) => candidate.id === id);
  return provider?.audio ?? { encoding: "linear16", sampleRate: 8000 };
}

// ------------------------------------------------------------------ schemas

/**
 * Provider ids as Zod enums, generated from the registry.
 *
 * Built with a spread into a tuple because `z.enum` needs a non-empty tuple type
 * rather than a `string[]`, and mapping over the registry loses that. The
 * assertion is sound: each registry array is a non-empty `as const` literal, so
 * the mapped result is a non-empty tuple of literal ids.
 */
function idsOf<T extends readonly { readonly id: string }[]>(list: T): [string, ...string[]] {
  const ids = list.map((entry) => entry.id);
  const [first, ...rest] = ids;
  if (first === undefined) {
    throw new Error("provider registry section is empty");
  }
  return [first, ...rest];
}

export const sttProviderIdSchema = z.enum(idsOf(sttProviders));
export const llmProviderIdSchema = z.enum(idsOf(llmProviders));
export const ttsProviderIdSchema = z.enum(idsOf(ttsProviders));
export const telephonyProviderIdSchema = z.enum(idsOf(telephonyProviders));
export const knowledgeProviderIdSchema = z.enum(idsOf(knowledgeProviders));
export const searchProviderIdSchema = z.enum(idsOf(searchProviders));
export const calendarProviderIdSchema = z.enum(idsOf(calendarProviders));
export const providerKindSchema = z.enum(providerKinds);
export const audioEncodingSchema = z.enum(audioEncodings);

/**
 * A model identifier.
 *
 * Deliberately not an enum of the lists above. Providers ship models faster than
 * we ship releases, and rejecting a model the provider already serves is worse
 * than accepting one it does not: the first blocks a user who is right, the
 * second produces a clear provider error on the first call.
 */
export const modelIdSchema = z.string().min(1).max(200);
