import {
  defaultAgentConfig,
  providers,
  type AgentConfig,
  type CalendarConfig,
  type McpToolChoice,
  type Provider,
  type TranscriberConfig,
  type TransferConfig,
} from "@voxai/core";
import { withAgentLanguage } from "./agent-languages";

/**
 * Turning the answers to the setup flow into an agent's configuration.
 *
 * A business user picks a purpose, a voice, what the agent can do and a phone line;
 * they are never asked which speech or language-model provider to use. Those are
 * chosen here from the providers the workspace has connected, preferring the one that
 * serves the agent's language best, and stay changeable in the agent's advanced
 * settings afterwards.
 *
 * Pure, so the choices are testable without a database or a browser.
 */

/** Languages whose speech an Indic specialist (Sarvam) recognises and speaks best. */
const INDIC_PRIMARY = new Set(["hi", "bn", "gu", "kn", "ml", "mr", "or", "pa", "ta", "te"]);

export function isIndic(language: string): boolean {
  const [primary, region] = language.split("-");
  return INDIC_PRIMARY.has(primary ?? "") || region === "IN";
}

/** Best first, per layer, for Indic and for other languages. Unconnected ones are skipped. */
const PREFERENCES = {
  stt: {
    indic: ["sarvam", "deepgram", "elevenlabs", "google", "azure", "assembly", "openai"],
    other: ["deepgram", "assembly", "elevenlabs", "google", "azure", "openai", "sarvam"],
  },
  tts: {
    indic: ["sarvam", "elevenlabs", "cartesia", "google", "azure", "smallest", "openai"],
    other: ["elevenlabs", "cartesia", "deepgram", "openai", "google", "azure", "smallest"],
  },
  llm: {
    indic: ["openai", "anthropic", "google", "sarvam", "groq", "together"],
    other: ["openai", "anthropic", "google", "groq", "together", "sarvam"],
  },
} as const;

/** The model to start a provider on, when its first listed one is not the best default. */
const PREFERRED_MODELS: ReadonlyMap<string, string> = new Map([
  ["stt:sarvam", "saaras:v3-realtime"],
  ["stt:deepgram", "nova-3"],
  ["tts:sarvam", "bulbul:v4-flash"],
  ["tts:elevenlabs", "eleven_turbo_v2_5"],
  ["llm:openai", "gpt-4.1-mini"],
  ["llm:sarvam", "sarvam-105b"],
]);

/** One layer's choice: a provider and the model to start it on. */
export type LayerChoice = { readonly provider: string; readonly model: string };

export type SetupProviders = {
  readonly stt: LayerChoice | null;
  readonly llm: LayerChoice | null;
  readonly tts: LayerChoice | null;
  /** Connected carriers, best first. The browser is never one. */
  readonly telephony: readonly string[];
};

function modelsOf(provider: Provider): readonly string[] {
  return "models" in provider ? provider.models : [];
}

/** The model a provider starts on: its preferred one when it has one, else its first. */
export function startingModel(kind: "stt" | "llm" | "tts", providerId: string): string | null {
  const catalogue: readonly Provider[] = providers[kind];
  const provider = catalogue.find((candidate) => candidate.id === providerId);
  if (provider === undefined) return null;
  const models = modelsOf(provider);
  const preferred = PREFERRED_MODELS.get(`${kind}:${provider.id}`);
  return preferred !== undefined && models.includes(preferred) ? preferred : (models[0] ?? null);
}

function chooseLayer(
  kind: "stt" | "llm" | "tts",
  connected: ReadonlySet<string>,
  language: string,
): LayerChoice | null {
  const catalogue: readonly Provider[] = providers[kind];
  const order = PREFERENCES[kind][isIndic(language) ? "indic" : "other"];
  const ranked = [
    ...order.flatMap((id) => catalogue.filter((provider) => provider.id === id)),
    // Anything connected but not in the list still beats nothing.
    ...catalogue.filter((provider) => !order.some((id) => id === provider.id)),
  ];
  const chosen = ranked.find((provider) => provider.runnable && connected.has(provider.id));
  if (chosen === undefined) return null;
  const model = startingModel(kind, chosen.id);
  return model === null ? null : { provider: chosen.id, model };
}

/** The providers a new agent in `language` starts on, from what the workspace has connected. */
export function chooseSetupProviders(
  connectedProviders: readonly string[],
  language: string,
): SetupProviders {
  const connected = new Set(connectedProviders);
  return {
    stt: chooseLayer("stt", connected, language),
    llm: chooseLayer("llm", connected, language),
    tts: chooseLayer("tts", connected, language),
    telephony: providers.telephony
      .filter((provider) => provider.runnable && provider.id !== "web")
      .filter((provider) => connected.has(provider.id))
      .map((provider) => provider.id),
  };
}

/**
 * What a new agent's recognition is tuned to, beyond the catalogue defaults: Indic speech
 * is told its language, and Sarvam waits longer inside a sentence, because a short
 * endpoint cut callers off mid-thought on live calls.
 */
export function transcriberBaseline(
  language: string,
  sttProvider: string,
): Pick<TranscriberConfig, "languageHints" | "endpointingMs"> {
  return {
    languageHints: isIndic(language) ? [language] : [],
    endpointingMs: sttProvider === "sarvam" ? 500 : defaultAgentConfig.transcriber.endpointingMs,
  };
}

/** The voice chosen in setup. */
export type SetupVoice = {
  readonly voiceId: string;
  readonly voiceName: string | null;
  readonly voiceGender: "female" | "male" | "neutral" | undefined;
};

/** Everything the setup flow collects. */
export type AgentSetupAnswers = {
  readonly name: string;
  readonly language: string;
  readonly secondLanguage: string | null;
  readonly greeting: string;
  readonly prompt: string;
  readonly voice: SetupVoice;
  readonly transfer: TransferConfig | null;
  readonly calendar: CalendarConfig | null;
  readonly webSearch: boolean;
  readonly mcpServerIds: readonly string[];
  readonly mcpToolChoices: readonly McpToolChoice[];
  readonly toolIds: readonly string[];
  readonly knowledgeBaseIds: readonly string[];
  readonly telephonyProvider: string;
};

/** Mutable, so the optional fields can be set one at a time. */
type ConfigDraft = { -readonly [Key in keyof AgentConfig]: AgentConfig[Key] };

/**
 * The configuration a set of answers produces, on the chosen providers. Fails only by
 * the save path's own validation, which the caller runs on the result.
 */
export function buildSetupConfig(
  answers: AgentSetupAnswers,
  chosen: { readonly stt: LayerChoice; readonly llm: LayerChoice; readonly tts: LayerChoice },
): AgentConfig {
  const base = withAgentLanguage(defaultAgentConfig, answers.language);
  const config: ConfigDraft = {
    ...base,
    telephonyProvider: answers.telephonyProvider,
    additionalLanguages:
      answers.secondLanguage === null || answers.secondLanguage === answers.language
        ? []
        : [answers.secondLanguage],
    transcriber: {
      ...base.transcriber,
      provider: chosen.stt.provider,
      model: chosen.stt.model,
      ...transcriberBaseline(answers.language, chosen.stt.provider),
    },
    llm: { ...base.llm, provider: chosen.llm.provider, model: chosen.llm.model },
    synthesizer: {
      ...base.synthesizer,
      provider: chosen.tts.provider,
      model: chosen.tts.model,
      voiceId: answers.voice.voiceId,
    },
    conversation: { ...base.conversation, welcomeMessage: answers.greeting },
    webSearch: answers.webSearch,
    mcpServerIds: [...answers.mcpServerIds],
    mcpToolChoices: answers.mcpToolChoices.filter((choice) =>
      answers.mcpServerIds.includes(choice.serverId),
    ),
    toolIds: [...answers.toolIds],
    knowledgeBaseIds: [...answers.knowledgeBaseIds],
  };
  if (answers.voice.voiceName !== null) {
    config.synthesizer = { ...config.synthesizer, voiceName: answers.voice.voiceName };
  }
  if (answers.voice.voiceGender !== undefined) {
    config.synthesizer = { ...config.synthesizer, voiceGender: answers.voice.voiceGender };
  }
  if (answers.transfer !== null) {
    config.conversation = { ...config.conversation, transfer: answers.transfer };
  }
  if (answers.calendar !== null) config.calendar = answers.calendar;
  return config;
}
