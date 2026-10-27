import {
  providerKinds,
  providers,
  type CredentialField,
  type Provider,
  type ProviderKind,
  type RunnableProviderIds,
} from "@voxai/core";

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
 * `isRequired` is whether a call cannot be placed without the layer. Knowledge is the
 * one that is not: the built-in store needs no account, so a workspace with no hosted
 * store is complete, and the summary must not count it as missing.
 */
export const LAYERS = [
  {
    kind: "llm",
    title: "Language model",
    short: "Model",
    description: "Decides what the agent says next.",
    isRequired: true,
  },
  {
    kind: "stt",
    title: "Speech recognition",
    short: "Listening",
    description: "Turns what the caller says into text, as they say it.",
    isRequired: true,
  },
  {
    kind: "tts",
    title: "Voice",
    short: "Voice",
    description: "Turns the agent's replies into audio.",
    isRequired: true,
  },
  {
    kind: "telephony",
    title: "Phone carrier",
    short: "Phone",
    description: "Places and receives the calls themselves.",
    isRequired: true,
  },
  {
    kind: "knowledge",
    title: "Knowledge storage",
    short: "Knowledge",
    description: "Stores documents agents look things up in.",
    isRequired: false,
  },
  {
    kind: "search",
    title: "Web search",
    short: "Search",
    description: "Lets agents look things up on the web mid-call, when you turn it on.",
    isRequired: false,
  },
  {
    kind: "calendar",
    title: "Calendars",
    short: "Calendar",
    description: "Lets agents check free times and book appointments during a call.",
    isRequired: false,
  },
] as const satisfies readonly {
  kind: ProviderKind;
  title: string;
  short: string;
  description: string;
  isRequired: boolean;
}[];

/**
 * How many connected providers each layer has, and whether the layers a call needs are
 * all covered. An optional layer shows its count but never holds `isComplete` back.
 */
export function layerCoverage(items: readonly Pick<ConnectionItem, "kind" | "isConnected">[]) {
  const layers = LAYERS.map((layer) => ({
    layer,
    connectedCount: items.filter((item) => item.kind === layer.kind && item.isConnected).length,
  }));
  const required = layers.filter((entry) => entry.layer.isRequired);
  const readyCount = required.filter((entry) => entry.connectedCount > 0).length;
  return {
    layers,
    readyCount,
    requiredCount: required.length,
    isComplete: readyCount === required.length,
  };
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
  const haystack = [item.name, item.id, layer.title, layer.short, item.kind]
    .join(" ")
    .toLowerCase();
  return needle.split(/\s+/).every((word) => haystack.includes(word));
}

/** "1 agent", "3 agents". */
export function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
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
  item: Pick<ConnectionItem, "kind" | "isConnected" | "agentCount" | "knowledgeBaseCount">,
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
    parts.push(
      item.isConnected
        ? `Used by ${pluralize(item.agentCount, "agent")}`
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
