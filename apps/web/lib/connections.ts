import {
  providerKinds,
  providers,
  type CredentialField,
  type Provider,
  type ProviderKind,
  type RunnableProviderIds,
} from "@voxai/core";
import { pluralize } from "./pluralize";

/**
 * What the Connections page knows about each provider, as plain data.
 *
 * Kept out of the components so the rules that decide what a user sees (what order,
 * what counts as a match, which of four states a connection is in) are testable
 * without rendering, and so a server component can build the list once and hand a
 * client component something it can serialise.
 */

/**
 * One provider in one layer.
 *
 * A credential is stored once per provider id, so OpenAI is connected for the model,
 * transcription and voice layers at once. It still gets an item per layer, because
 * each layer is a list of choices and each choice has its own count of agents.
 */
export type ConnectionItem = {
  readonly kind: ProviderKind;
  readonly id: string;
  readonly name: string;
  readonly fields: readonly CredentialField[];
  /** Where a user gets their key. Null when the provider has no console page. */
  readonly docsUrl: string | null;
  readonly isConnected: boolean;
  /** Masked tail of the stored secret. Null when nothing is stored. */
  readonly displayHint: string | null;
  /** When a test last passed. Null when never tested, or when the last test failed. */
  readonly verifiedAt: Date | null;
  /** Why the last test failed. A provider's message, never a credential. */
  readonly lastErrorMessage: string | null;
  readonly isTestable: boolean;
  /** Why it cannot be tested, when it cannot. Null when it can. */
  readonly untestableReason: string | null;
  /** Agents whose live version names this provider for this layer. */
  readonly agentCount: number;
  /** Those agents by name, one per count, for "Used by Clinic reception and 2 more". */
  readonly agentNames: readonly string[];
  /** What this provider can and cannot do, in a clause: "Call transfer, keypad tones". */
  readonly note: string | null;
  /** Knowledge bases embedding with this provider's key. */
  readonly knowledgeBaseCount: number;
  /** What the same key also covers, when it is more than this layer. */
  readonly alsoCovers: readonly ProviderKind[];
  /**
   * For a provider connected by signing in (Google Calendar): the route that starts it, or
   * why it cannot be offered yet. Null for a provider connected with a key form.
   */
  readonly signIn: SignInOption | null;
};

/** How a sign-in provider is connected: a button, or the setup it is waiting on. */
export type SignInOption =
  | { readonly kind: "available"; readonly href: string; readonly label: string }
  | { readonly kind: "unavailable"; readonly reason: string };

/** A provider the catalogue lists but Bulbula cannot run a call on yet. */
export type ComingSoonItem = {
  readonly kind: ProviderKind;
  readonly id: string;
  readonly name: string;
};

/**
 * The layers, in the order a person thinks about a call, with the words used for each.
 *
 * The model comes first because it is the part with the most choice, and telephony
 * comes after the two speech layers because it is the one that needs an account
 * outside the product. `short` is the noun a summary uses; `title` heads the group.
 *
 * `isRequired` is whether a call cannot be placed without the layer, and decides whether
 * its card sits in the main grid or under "Optional". Knowledge is not required: the
 * built-in store needs no account, so a workspace with no hosted store is complete.
 *
 * `jobTitle` is the layer named for the job it does, which is how the page headings and
 * the "what a call needs" tiles say it; `title` is the older name for the same layer.
 */
export const LAYERS = [
  {
    kind: "llm",
    title: "Language model",
    jobTitle: "Language model",
    short: "Model",
    description: "Decides what the agent says next.",
    isRequired: true,
  },
  {
    kind: "stt",
    title: "Speech recognition",
    jobTitle: "Speech to text",
    short: "Listening",
    description: "Turns what the caller says into text, as they say it.",
    isRequired: true,
  },
  {
    kind: "tts",
    title: "Voice",
    jobTitle: "Text to speech",
    short: "Voice",
    description: "Turns the agent's replies into audio.",
    isRequired: true,
  },
  {
    kind: "telephony",
    title: "Phone carrier",
    jobTitle: "Telephony",
    short: "Phone",
    description: "Places and receives the calls themselves.",
    isRequired: true,
  },
  {
    kind: "knowledge",
    title: "Knowledge storage",
    jobTitle: "Knowledge storage",
    short: "Knowledge",
    description: "Stores documents agents look things up in. Built-in storage needs no account.",
    isRequired: false,
  },
  {
    kind: "search",
    title: "Web search",
    jobTitle: "Web search",
    short: "Search",
    description:
      "Lets agents look things up on the web mid-call, when you turn it on. One is enough.",
    isRequired: false,
  },
  {
    kind: "calendar",
    title: "Calendars",
    jobTitle: "Calendars",
    short: "Calendar",
    description: "Lets agents check free times and book appointments during a call.",
    isRequired: false,
  },
] as const satisfies readonly {
  kind: ProviderKind;
  title: string;
  jobTitle: string;
  short: string;
  description: string;
  isRequired: boolean;
}[];

/**
 * The four jobs every call needs, with the words for when one has no provider yet.
 *
 * `connect` labels the button on the tile, `missing` heads the banner on the job's card,
 * and `cannot` finishes "4 agents can't ___ until you connect one".
 */
export const CALL_NEEDS = [
  {
    kind: "llm",
    connect: "Connect a model",
    missing: "No language model is connected",
    cannot: "answer",
  },
  {
    kind: "stt",
    connect: "Connect a transcriber",
    missing: "No speech recognition is connected",
    cannot: "listen",
  },
  {
    kind: "tts",
    connect: "Connect a voice",
    missing: "No voice is connected",
    cannot: "speak",
  },
  {
    kind: "telephony",
    connect: "Connect a carrier",
    missing: "No phone carrier is connected",
    cannot: "take calls",
  },
] as const satisfies readonly {
  kind: ProviderKind;
  connect: string;
  missing: string;
  cannot: string;
}[];

/** "A", "A and B", "A, B and C", and past `max` names "A, B and 2 more". */
export function joinNames(names: readonly string[], max = 3): string {
  if (names.length <= max) {
    const last = names.at(-1);
    if (last === undefined) return "";
    return names.length === 1 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
  }
  const shown = names.slice(0, max - 1);
  return `${shown.join(", ")} and ${names.length - shown.length} more`;
}

/** One of the four jobs a call needs, as the page's tiles and summary read it. */
export type CallNeed = {
  readonly kind: ProviderKind;
  readonly job: string;
  readonly connect: string;
  readonly isCovered: boolean;
  /** Names of the connected providers doing this job. */
  readonly connectedNames: readonly string[];
  /** Live agents naming a provider for this job that is not connected, so they cannot run. */
  readonly blockedAgents: number;
};

/**
 * Whether each job a call needs has a provider, and what is stuck if not.
 *
 * `blockedAgents` sums the agents naming an unconnected provider for the job. An agent
 * names one provider per job, so the sum counts each agent once.
 */
export function callNeeds(
  items: readonly Pick<ConnectionItem, "kind" | "name" | "isConnected" | "agentCount">[],
) {
  const needs = CALL_NEEDS.map((need): CallNeed => {
    const inLayer = items.filter((item) => item.kind === need.kind);
    const connected = inLayer.filter((item) => item.isConnected);
    return {
      kind: need.kind,
      job: layerFor(need.kind).jobTitle,
      connect: need.connect,
      isCovered: connected.length > 0,
      connectedNames: connected.map((item) => item.name),
      blockedAgents: inLayer
        .filter((item) => !item.isConnected)
        .reduce((sum, item) => sum + item.agentCount, 0),
    };
  });

  const coveredCount = needs.filter((need) => need.isCovered).length;
  const missing = needs.filter((need) => !need.isCovered);

  const lead =
    missing.length === 0
      ? `All ${needs.length} jobs are covered.`
      : `${coveredCount} of ${needs.length} jobs are covered.`;
  const rest = missing
    .map((need) => {
      const cannot = CALL_NEEDS.find((candidate) => candidate.kind === need.kind)?.cannot;
      const blocked =
        need.blockedAgents > 0 && cannot !== undefined
          ? `, so ${pluralize(need.blockedAgents, "agent")} can't ${cannot} yet`
          : "";
      return `${need.job} still needs a provider${blocked}.`;
    })
    .join(" ");

  return { needs, coveredCount, lead, rest, isComplete: missing.length === 0 };
}

/**
 * The warning on the card of a job that has no provider: what is blocked and which
 * providers the agents already name. Null when the job is covered or is not one a call
 * needs.
 */
export function missingLayerNotice(
  kind: ProviderKind,
  items: readonly Pick<ConnectionItem, "kind" | "name" | "isConnected" | "agentCount">[],
): { readonly title: string; readonly body: string } | null {
  const need = CALL_NEEDS.find((candidate) => candidate.kind === kind);
  const inLayer = items.filter((item) => item.kind === kind);
  if (need === undefined || inLayer.some((item) => item.isConnected)) return null;

  const blocked = inLayer.reduce((sum, item) => sum + item.agentCount, 0);
  const named = inLayer
    .filter((item) => item.agentCount > 0)
    .toSorted((a, b) => b.agentCount - a.agentCount)
    .map((item) => item.name);

  const sentences: string[] = [
    blocked > 0
      ? `${pluralize(blocked, "agent")} can't ${need.cannot} until you connect one.`
      : `Connect one before an agent can ${need.cannot}.`,
  ];
  const [first, second] = named;
  if (first !== undefined && second === undefined) {
    sentences.push(
      blocked === 1
        ? `${first} is the one it already names.`
        : `${first} is the one they already name.`,
    );
  } else if (first !== undefined && second !== undefined && named.length === 2) {
    sentences.push(`${first} and ${second} are the two they already name.`);
  } else if (first !== undefined && second !== undefined) {
    sentences.push(`They already name ${first}, ${second} and ${named.length - 2} more.`);
  }

  return { title: need.missing, body: sentences.join(" ") };
}

/**
 * What a provider can and cannot do, as a clause for its row. Read from the registry's
 * own flags, so it cannot drift from what the engine does. Null when there is nothing
 * worth saying beyond the name.
 */
export function providerNote(provider: Provider): string | null {
  if (provider.kind === "telephony") {
    if (provider.callTransfer && provider.dtmf) return "Call transfer, keypad tones";
    if (provider.dtmf) return "Keypad tones, no call transfer";
    if (provider.callTransfer) return "Call transfer, no keypad tones";
    return "No call transfer or keypad tones";
  }
  if (provider.kind === "tts") {
    const extras = [
      provider.voiceCloning ? "voice cloning" : null,
      provider.speedControl ? "speaking rate" : null,
    ].filter((part): part is string => part !== null);
    const sentences = [
      provider.streaming ? "Streams audio as it is generated" : null,
      extras.length === 0 ? null : joinNames(extras),
    ].filter((part): part is string => part !== null);
    if (sentences.length === 0) return null;
    return sentences.map((s) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`).join(". ");
  }
  if (provider.kind === "llm" && provider.id === "custom") {
    return "Ollama, vLLM, LM Studio or any proxy you run";
  }
  return null;
}

export function layerFor(kind: ProviderKind) {
  const layer = LAYERS.find((candidate) => candidate.kind === kind);
  if (layer === undefined) {
    throw new Error(`no layer for provider kind ${kind}`);
  }
  return layer;
}

/** A runnable provider of one kind, so a starter entry cannot name an id the kind lacks. */
type RunnableProviderRef = {
  [Kind in ProviderKind]: { readonly kind: Kind; readonly id: RunnableProviderIds[Kind] };
}[ProviderKind];

/**
 * The four a first-time user should connect, one per layer.
 *
 * Chosen because each is the most common choice for its layer and because OpenAI alone
 * covers three of them: a workspace with OpenAI and Twilio can already make a call.
 */
export const STARTER_SET = [
  { kind: "llm", id: "openai" },
  { kind: "stt", id: "deepgram" },
  { kind: "tts", id: "elevenlabs" },
  { kind: "telephony", id: "twilio" },
] as const satisfies readonly RunnableProviderRef[];

export function isStarter(item: Pick<ConnectionItem, "kind" | "id">): boolean {
  return STARTER_SET.some((entry) => entry.kind === item.kind && entry.id === item.id);
}

/*
  Widened to the `Provider` union on the way out. `providers[kind]` is a union of
  `as const` tuples, which cannot be filtered directly, and the widened type is the
  shape these helpers want anyway.
*/
function catalogueFor(kind: ProviderKind): readonly Provider[] {
  return providers[kind];
}

/** Runnable providers of a kind. */
export function runnableIn(kind: ProviderKind): readonly Provider[] {
  return catalogueFor(kind).filter((provider) => provider.runnable);
}

/** The other layers a provider's one key also serves, for "also covers" on a row. */
export function otherKindsServedBy(kind: ProviderKind, id: string): readonly ProviderKind[] {
  return providerKinds.filter(
    (other) => other !== kind && runnableIn(other).some((provider) => provider.id === id),
  );
}

export function comingSoonItems(): readonly ComingSoonItem[] {
  return providerKinds.flatMap((kind) =>
    catalogueFor(kind)
      .filter((provider) => !provider.runnable)
      .map((provider) => ({ kind, id: provider.id, name: provider.name })),
  );
}

/** The four states a connection can be in, and the word and dot colour for each. */
export type ConnectionState = {
  readonly key: "not-connected" | "untested" | "verified" | "failed";
  readonly label: string;
  readonly tone: "neutral" | "warning" | "success" | "danger";
};

/**
 * "Connected" and "working" are different claims. A key nobody has tested says exactly
 * that, a tested one says so, and a failed one says it failed, so nobody debugs a call
 * on a key the page called good.
 */
export function connectionState(
  item: Pick<ConnectionItem, "isConnected" | "verifiedAt" | "lastErrorMessage">,
): ConnectionState {
  if (!item.isConnected) {
    return { key: "not-connected", label: "Not connected", tone: "neutral" };
  }
  if (item.lastErrorMessage !== null) {
    return { key: "failed", label: "Test failed", tone: "danger" };
  }
  if (item.verifiedAt !== null) {
    return { key: "verified", label: "Verified", tone: "success" };
  }
  return { key: "untested", label: "Untested", tone: "warning" };
}

/**
 * Connected providers first, then the rest in catalogue order.
 *
 * Stable on purpose: inside each half the registry's order is kept, because it already
 * puts the most common provider first, and a sort by name would bury it.
 */
export function connectedFirst<T extends Pick<ConnectionItem, "isConnected">>(
  items: readonly T[],
): T[] {
  return [
    ...items.filter((item) => item.isConnected),
    ...items.filter((item) => !item.isConnected),
  ];
}

/**
 * Row order inside a layer: connected first, and the OpenAI-compatible endpoint right
 * behind them. It is last in the catalogue, but it is how Ollama, vLLM, LM Studio and
 * any proxy connect, so it must never sit behind "Show all".
 */
export function orderLayer<T extends Pick<ConnectionItem, "isConnected" | "id">>(
  items: readonly T[],
): T[] {
  const ordered = connectedFirst(items);
  const custom = ordered.find((item) => item.id === "custom" && !item.isConnected);
  if (custom === undefined) return ordered;
  const connectedCount = ordered.filter((item) => item.isConnected).length;
  const rest = ordered.filter((item) => item !== custom);
  return [...rest.slice(0, connectedCount), custom, ...rest.slice(connectedCount)];
}

/**
 * Whether a search matches. Name, id and layer words all count, so "voice", "stt" and
 * "eleven" all find what a person means. Whitespace-only searches match everything.
 */
export function matchesQuery(
  item: { readonly kind: ProviderKind; readonly id: string; readonly name: string },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  const layer = layerFor(item.kind);
  const haystack = [item.name, item.id, layer.title, layer.jobTitle, layer.short, item.kind]
    .join(" ")
    .toLowerCase();
  return needle.split(/\s+/).every((word) => haystack.includes(word));
}

/**
 * One provider as the Connections list shows it: one row however many jobs its key does.
 *
 * Credentials are stored one row per provider id, so connecting OpenAI connects it for the
 * model, listening and voice at once. The page used to show it once per job, three times
 * over; an entry is that one connection, with the jobs it does listed on it.
 */
export type ProviderEntry = {
  readonly id: string;
  /** The provider's name. Where its jobs carry product names, the words they share. */
  readonly name: string;
  /** The jobs this provider does, in layer order. */
  readonly kinds: readonly ProviderKind[];
  /** The item its drawer saves, tests and removes through: the first job it does. */
  readonly primary: ConnectionItem;
  readonly items: readonly ConnectionItem[];
  readonly isConnected: boolean;
  /** Agents using it for any job, each named once. */
  readonly agentNames: readonly string[];
};

/** "Google" from "Google Gemini" and "Google Speech-to-Text"; the one name when they agree. */
function sharedName(names: readonly string[]): string {
  const [first, ...rest] = names;
  if (first === undefined) return "";
  if (rest.every((name) => name === first)) return first;
  const words = first.split(" ");
  let count = words.length;
  for (const name of rest) {
    const other = name.split(" ");
    let same = 0;
    while (same < count && words[same] === other[same]) same += 1;
    count = same;
  }
  return count === 0 ? first : words.slice(0, count).join(" ");
}

/** Every provider once, with the jobs it does, in the order its first job's layer comes. */
export function providerEntries(items: readonly ConnectionItem[]): readonly ProviderEntry[] {
  const byId = new Map<string, ConnectionItem[]>();
  for (const layer of LAYERS) {
    for (const item of items.filter((candidate) => candidate.kind === layer.kind)) {
      const group = byId.get(item.id);
      if (group === undefined) byId.set(item.id, [item]);
      else group.push(item);
    }
  }
  return [...byId.values()].flatMap((group): ProviderEntry[] => {
    const [primary] = group;
    if (primary === undefined) return [];
    return [
      {
        id: primary.id,
        name: sharedName(group.map((item) => item.name)),
        kinds: group.map((item) => item.kind),
        primary,
        items: group,
        isConnected: group.some((item) => item.isConnected),
        agentNames: [...new Set(group.flatMap((item) => item.agentNames))],
      },
    ];
  });
}

/** Which providers the list shows: all of them, one job's, or the optional jobs'. */
export type ConnectionFilter = "all" | "llm" | "stt" | "tts" | "telephony" | "optional";

export function entryMatchesFilter(entry: ProviderEntry, filter: ConnectionFilter): boolean {
  if (filter === "all") return true;
  if (filter === "optional") return entry.kinds.some((kind) => !layerFor(kind).isRequired);
  return entry.kinds.includes(filter);
}

/** A search matches an entry when it matches any of the jobs the entry does. */
export function entryMatchesQuery(entry: ProviderEntry, query: string): boolean {
  return entry.items.some((item) => matchesQuery(item, query));
}

/**
 * Connected first, then the starter set and the OpenAI-compatible endpoint, then providers
 * for the jobs a call needs, then the optional ones. Inside each group the registry's order is kept, because it already
 * puts the most common choice first.
 */
export function orderEntries(entries: readonly ProviderEntry[]): ProviderEntry[] {
  const rank = (entry: ProviderEntry): number => {
    if (entry.isConnected) return 0;
    // The OpenAI-compatible endpoint is how Ollama, vLLM and any proxy connect, so it
    // never sits behind "Show all".
    if (entry.items.some(isStarter) || entry.id === "custom") return 1;
    if (entry.kinds.some((kind) => layerFor(kind).isRequired)) return 2;
    return 3;
  };
  return entries
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .toSorted((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ entry }) => entry);
}

/** "Model, listening and voice": the jobs one key covers, as a phrase. */
export function jobsPhrase(kinds: readonly ProviderKind[]): string {
  const phrase = joinNames(
    kinds.map((kind) => layerFor(kind).short.toLowerCase()),
    kinds.length,
  );
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

/**
 * What disconnecting breaks, as a clause to follow "Disconnecting deletes the stored
 * key". Null when nothing depends on the provider. A knowledge store's dependants are
 * the bases kept in it, not agents.
 */
export function disconnectConsequence(
  item: Pick<ConnectionItem, "kind" | "agentCount" | "knowledgeBaseCount">,
): string | null {
  if (item.kind === "knowledge") {
    if (item.knowledgeBaseCount === 0) return null;
    const bases = item.knowledgeBaseCount === 1 ? "the knowledge base" : "the knowledge bases";
    return `pages cannot be added to or removed from ${bases} stored here until you reconnect`;
  }
  if (item.agentCount === 0) return null;
  const agents = item.agentCount === 1 ? "the agent" : "the agents";
  return `${agents} using it will stop working until it is reconnected`;
}

/**
 * The line under a row's name: what is stored, and who depends on it.
 *
 * An unconnected provider that agents already name is the one case worth a warning
 * rather than a count, because those agents cannot take a call until it is connected.
 */
export function usageSummary(
  item: Pick<ConnectionItem, "kind" | "isConnected" | "agentCount" | "knowledgeBaseCount"> & {
    /** When given and matching the count, the agents are named instead of counted. */
    readonly agentNames?: readonly string[];
  },
): { readonly text: string; readonly isWarning: boolean } | null {
  // No agent names a knowledge store; bases live in it.
  if (item.kind === "knowledge") {
    if (item.knowledgeBaseCount > 0) {
      return {
        text: `${pluralize(item.knowledgeBaseCount, "knowledge base")} stored here`,
        isWarning: !item.isConnected,
      };
    }
    return item.isConnected
      ? { text: "No knowledge base stored here yet", isWarning: false }
      : null;
  }

  const parts: string[] = [];
  if (item.agentCount > 0) {
    // Names say who is affected by a working provider. A missing one is a count: the
    // warning is that agents cannot run, and a list of names would bury that.
    const names = item.agentNames ?? [];
    parts.push(
      item.isConnected
        ? `Used by ${names.length === item.agentCount ? joinNames(names) : pluralize(item.agentCount, "agent")}`
        : `Needed by ${pluralize(item.agentCount, "agent")}`,
    );
  }
  if (item.knowledgeBaseCount > 0) {
    parts.push(`${pluralize(item.knowledgeBaseCount, "knowledge base")} embed with it`);
  }
  if (parts.length > 0) {
    return { text: parts.join(" · "), isWarning: !item.isConnected };
  }
  if (item.isConnected) {
    return { text: "Not used by any agent yet", isWarning: false };
  }
  return null;
}
