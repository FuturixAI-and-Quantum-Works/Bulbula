import { chooseSetupProviders, isIndic, type LayerChoice } from "./agent-setup";

/**
 * The speech-to-text, language model and text-to-speech combinations worth offering as
 * one-click starting points, and which of them a workspace can use.
 *
 * A preset is only ever suggested when every provider it names is connected, so nothing
 * here sends a person to a stack they cannot run. A workspace that has connected a
 * mix no preset covers still gets one suggestion, assembled from whatever it holds per
 * layer, so the suggestions are never empty while the three layers can be served.
 *
 * Pure, so which presets show for which connections is testable without a browser.
 */

export type StackSlots = {
  readonly stt: LayerChoice;
  readonly llm: LayerChoice;
  readonly tts: LayerChoice;
};

export type StackPreset = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** Presets for Indian languages are listed first when the agent speaks one. */
  readonly favoredFor: "indic" | "any";
  readonly slots: StackSlots;
};

export const STACK_PRESETS: readonly StackPreset[] = [
  {
    id: "sarvam-end-to-end",
    label: "Sarvam end to end",
    description: "Best for Hindi and other Indian languages.",
    favoredFor: "indic",
    slots: {
      stt: { provider: "sarvam", model: "saaras:v3-realtime" },
      llm: { provider: "sarvam", model: "sarvam-105b" },
      tts: { provider: "sarvam", model: "bulbul:v4-flash" },
    },
  },
  {
    id: "sarvam-openai",
    label: "Sarvam voice with OpenAI",
    description: "Indian-language speech, with OpenAI doing the thinking.",
    favoredFor: "indic",
    slots: {
      stt: { provider: "sarvam", model: "saaras:v3-realtime" },
      llm: { provider: "openai", model: "gpt-4.1-mini" },
      tts: { provider: "sarvam", model: "bulbul:v4-flash" },
    },
  },
  {
    id: "openai-end-to-end",
    label: "OpenAI end to end",
    description: "One provider for listening, thinking and speaking.",
    favoredFor: "any",
    slots: {
      stt: { provider: "openai", model: "gpt-4o-mini-transcribe" },
      llm: { provider: "openai", model: "gpt-4.1-mini" },
      tts: { provider: "openai", model: "gpt-4o-mini-tts" },
    },
  },
  {
    id: "deepgram-openai-elevenlabs",
    label: "Deepgram, OpenAI and ElevenLabs",
    description: "Accurate listening and the most natural voices.",
    favoredFor: "any",
    slots: {
      stt: { provider: "deepgram", model: "nova-3" },
      llm: { provider: "openai", model: "gpt-4.1-mini" },
      tts: { provider: "elevenlabs", model: "eleven_turbo_v2_5" },
    },
  },
  {
    id: "deepgram-groq-cartesia",
    label: "Deepgram, Groq and Cartesia",
    description: "The fastest replies.",
    favoredFor: "any",
    slots: {
      stt: { provider: "deepgram", model: "nova-3" },
      llm: { provider: "groq", model: "llama-3.3-70b-versatile" },
      tts: { provider: "cartesia", model: "sonic-3" },
    },
  },
];

/** Two stacks are the same suggestion when they use the same providers, whatever the model. */
function sameProviders(first: StackSlots, second: StackSlots): boolean {
  return (
    first.stt.provider === second.stt.provider &&
    first.llm.provider === second.llm.provider &&
    first.tts.provider === second.tts.provider
  );
}

/**
 * The stacks to suggest for a workspace: each preset whose three providers are all
 * connected, then, when the connections cover all three layers in some other mix, one
 * stack assembled from them. `language` puts the Indian-language presets first for an
 * agent that speaks one.
 */
export function suggestedStacks(
  connectedProviders: readonly string[],
  language = "en-US",
): readonly StackPreset[] {
  const connected = new Set(connectedProviders);
  const wantsIndic = isIndic(language);
  const usable = STACK_PRESETS.filter((preset) =>
    [preset.slots.stt, preset.slots.llm, preset.slots.tts].every((slot) =>
      connected.has(slot.provider),
    ),
  );
  const ordered = [
    ...usable.filter((preset) => (preset.favoredFor === "indic") === wantsIndic),
    ...usable.filter((preset) => (preset.favoredFor === "indic") !== wantsIndic),
  ];

  const assembled = chooseSetupProviders(connectedProviders, language);
  if (assembled.stt === null || assembled.llm === null || assembled.tts === null) return ordered;
  const slots: StackSlots = { stt: assembled.stt, llm: assembled.llm, tts: assembled.tts };
  if (ordered.some((preset) => sameProviders(preset.slots, slots))) return ordered;
  return [
    ...ordered,
    {
      id: "from-your-connections",
      label: "From your connections",
      description: "Put together from the providers you have connected.",
      favoredFor: "any",
      slots,
    },
  ];
}
