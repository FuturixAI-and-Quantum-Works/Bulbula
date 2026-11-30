import {
  sectionForPath as advancedSectionForPath,
  type AdvancedSectionId,
} from "../../lib/advanced-settings";

/**
 * Where on the editor a setting lives: one of its four cards, or a section of the Advanced
 * settings sheet.
 *
 * Both a refused save and the unsaved bar need the answer. A refused save has to take the
 * person to the field, which is a scroll for a card and an opened sheet for a section, and
 * the bar names the places that hold edits.
 */

export const EDITOR_CARD_IDS = ["says", "voice", "abilities", "phone"] as const;

export type EditorCardId = (typeof EDITOR_CARD_IDS)[number];

/** The cards' names, as the page titles them and the unsaved bar lists them. */
export const EDITOR_CARD_LABELS = {
  says: "What it says",
  voice: "Voice and models",
  abilities: "Abilities",
  phone: "Phone",
} as const satisfies Record<EditorCardId, string>;

export const ADVANCED_LABEL = "Advanced settings";

export type Place =
  | { readonly kind: "card"; readonly card: EditorCardId }
  | { readonly kind: "advanced"; readonly section: AdvancedSectionId };

/**
 * The settings the cards hold, by path prefix. A prefix matches whole segments, so the
 * greeting's own path does not claim `welcomeMessageDelayMs`, which the sheet holds.
 *
 * The provider and model of each service are the stack's, and the voice itself is chosen
 * under it. Everything else under `config.llm`, `config.transcriber`, `config.synthesizer`
 * and `config.conversation` is tuning and belongs to the sheet.
 */
const CARD_PREFIXES = [
  { prefix: "name", card: "says" },
  { prefix: "description", card: "says" },
  { prefix: "systemPrompt", card: "says" },
  { prefix: "config.primaryLanguage", card: "says" },
  { prefix: "config.additionalLanguages", card: "says" },
  { prefix: "config.conversation.welcomeMessage", card: "says" },
  { prefix: "config.transcriber.provider", card: "voice" },
  { prefix: "config.transcriber.model", card: "voice" },
  { prefix: "config.llm.provider", card: "voice" },
  { prefix: "config.llm.model", card: "voice" },
  { prefix: "config.synthesizer.provider", card: "voice" },
  { prefix: "config.synthesizer.model", card: "voice" },
  { prefix: "config.synthesizer.voiceId", card: "voice" },
  { prefix: "config.synthesizer.voiceName", card: "voice" },
  { prefix: "config.synthesizer.voiceGender", card: "voice" },
  { prefix: "config.conversation.transfer", card: "abilities" },
  { prefix: "config.toolIds", card: "abilities" },
  { prefix: "config.knowledgeBaseIds", card: "abilities" },
  { prefix: "config.webSearch", card: "abilities" },
  { prefix: "config.mcpServerIds", card: "abilities" },
  { prefix: "config.mcpToolChoices", card: "abilities" },
  { prefix: "config.calendar", card: "abilities" },
  { prefix: "config.telephonyProvider", card: "phone" },
] as const satisfies readonly { prefix: string; card: EditorCardId }[];

/** Whether a path is the prefix itself or inside it, by whole segments. */
function isUnder(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}.`);
}

/** The card or sheet section that holds a field, or undefined for one nothing edits. */
export function placeForPath(path: string): Place | undefined {
  const entry = CARD_PREFIXES.find((candidate) => isUnder(path, candidate.prefix));
  if (entry !== undefined) return { kind: "card", card: entry.card };
  const section = advancedSectionForPath(path);
  return section === undefined ? undefined : { kind: "advanced", section };
}

/**
 * The names of the places that hold these paths: each card once, in page order, then
 * "Advanced settings" once however many of its sections changed.
 */
export function placeLabels(paths: Iterable<string>): string[] {
  const cards = new Set<EditorCardId>();
  let hasAdvanced = false;
  for (const path of paths) {
    const place = placeForPath(path);
    if (place?.kind === "card") cards.add(place.card);
    if (place?.kind === "advanced") hasAdvanced = true;
  }
  return [
    ...EDITOR_CARD_IDS.filter((card) => cards.has(card)).map((card) => EDITOR_CARD_LABELS[card]),
    ...(hasAdvanced ? [ADVANCED_LABEL] : []),
  ];
}

/** The cards that hold at least one of these paths, for the "Edited" marks. */
export function cardsWithPaths(paths: Iterable<string>): ReadonlySet<EditorCardId> {
  const cards = new Set<EditorCardId>();
  for (const path of paths) {
    const place = placeForPath(path);
    if (place?.kind === "card") cards.add(place.card);
  }
  return cards;
}
