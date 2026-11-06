import { findProvider, providers, type Provider } from "@voxai/core";
import { chooseSetupProviders, startingModel, type LayerChoice } from "./agent-setup";
import { pluralize } from "./pluralize";
import type { StackSlots } from "./stack-presets";

/**
 * What the stack card and its pickers need to know about the three layers of a call,
 * and which of them the workspace's connections can serve.
 *
 * A credential is stored per provider id, so OpenAI being connected serves all three
 * layers at once, while Deepgram serves hearing and speaking but not thinking. Everything
 * here reads the registry rather than naming providers, and only counts providers
 * `@voxai/providers` can actually run.
 *
 * Pure, so what the picker shows for a set of connections is testable without a browser.
 */

export type StackKind = keyof StackSlots;

export const STACK_KINDS = ["stt", "llm", "tts"] as const satisfies readonly StackKind[];

type LayerCopy = {
  /** The one-word job, as the row heads it. */
  readonly role: string;
  /** The layer in plain words, under the role and in a picker's search label. */
  readonly noun: string;
  /** What the row's Change button is called for assistive technology. */
  readonly changeLabel: string;
  /** The picker's accessible name. */
  readonly pickerTitle: string;
  /** Said on a row whose layer nothing connected can serve. */
  readonly missing: string;
};

export const STACK_LAYER_COPY = {
  stt: {
    role: "Hears",
    noun: "Speech to text",
    changeLabel: "Change speech to text provider",
    pickerTitle: "Choose a speech to text model",
    missing: "No speech to text provider is connected.",
  },
  llm: {
    role: "Thinks",
    noun: "Language model",
    changeLabel: "Change language model provider",
    pickerTitle: "Choose a language model",
    missing: "No language model provider is connected.",
  },
  tts: {
    role: "Speaks",
    noun: "Text to speech",
    changeLabel: "Change text to speech provider",
    pickerTitle: "Choose a text to speech model",
    missing: "No text to speech provider is connected.",
  },
} as const satisfies Record<StackKind, LayerCopy>;

/** How the registry asks for a model id that has no suggestions to pick from. */
export type ModelPrompt = {
  readonly label: string;
  readonly placeholder: string;
  readonly hint: string;
};

function modelsOf(provider: Provider): readonly string[] {
  return "models" in provider ? provider.models : [];
}

function promptOf(provider: Provider): ModelPrompt | null {
  if (!("modelPrompt" in provider)) return null;
  return provider.modelPrompt ?? null;
}

function runnableProviders(kind: StackKind): readonly Provider[] {
  const catalogue: readonly Provider[] = providers[kind];
  return catalogue.filter((provider) => provider.runnable);
}

function isProviderConnected(provider: Provider, connected: ReadonlySet<string>): boolean {
  return provider.credentials.length === 0 || connected.has(provider.id);
}

/**
 * The layers no connected provider can serve, in the order the card shows them. Empty
 * when the connections cover all three, and all three for a workspace with nothing
 * connected.
 */
export function unservedLayers(connectedProviders: readonly string[]): readonly StackKind[] {
  const connected = new Set(connectedProviders);
  return STACK_KINDS.filter(
    (kind) => !runnableProviders(kind).some((provider) => isProviderConnected(provider, connected)),
  );
}

/** The registry's name for a provider, or the id itself for one the catalogue lacks. */
export function providerLabel(kind: StackKind, providerId: string): string {
  return findProvider(kind, providerId)?.name ?? providerId;
}

/** Whether two stacks pick the same provider and model for every layer. */
export function isSameStack(first: StackSlots, second: StackSlots): boolean {
  return STACK_KINDS.every(
    (kind) =>
      first[kind].provider === second[kind].provider && first[kind].model === second[kind].model,
  );
}

/**
 * Where a layer's current choice stands. `unavailable` is a provider the catalogue no
 * longer lists, or one Bulbula cannot run calls on yet: a stored config can name either.
 */
export type SlotStatus = "connected" | "not-connected" | "unavailable";

export function slotStatus(
  kind: StackKind,
  choice: LayerChoice,
  connectedProviders: readonly string[],
): SlotStatus {
  const provider = findProvider(kind, choice.provider);
  if (provider === undefined || !provider.runnable) return "unavailable";
  return isProviderConnected(provider, new Set(connectedProviders)) ? "connected" : "not-connected";
}

export type PickerModel = {
  readonly id: string;
  readonly isSelected: boolean;
  /** The model the provider starts on, which the picker marks as the suggested one. */
  readonly isSuggested: boolean;
};

export type PickerProvider = {
  readonly id: string;
  readonly name: string;
  readonly models: readonly PickerModel[];
  /** False for a provider whose model ids only the user knows, such as an Azure deployment. */
  readonly hasModelList: boolean;
  readonly modelPrompt: ModelPrompt | null;
  /** The search matched the provider itself, not only some of its models. */
  readonly matchesQuery: boolean;
  /** What a provider that is not connected offers, in a few words. */
  readonly detail: string;
};

export type PickerView = {
  readonly connected: readonly PickerProvider[];
  readonly notConnected: readonly PickerProvider[];
};

function describeProvider(
  kind: StackKind,
  provider: Provider,
  selected: LayerChoice,
  matchesQuery: boolean,
  modelFilter: (model: string) => boolean,
): PickerProvider {
  const listed = modelsOf(provider);
  const isSelectedProvider = selected.provider === provider.id;
  // A model the config holds that the registry does not list still has to show as the
  // chosen one, or the picker would claim nothing is selected for an agent that works.
  const ownModel =
    isSelectedProvider && selected.model !== "" && !listed.includes(selected.model)
      ? [selected.model]
      : [];
  const suggested = startingModel(kind, provider.id);
  const models = [...ownModel, ...listed].filter(modelFilter).map((id) => ({
    id,
    isSelected: isSelectedProvider && id === selected.model,
    isSuggested: id === suggested,
  }));
  return {
    id: provider.id,
    name: provider.name,
    models,
    hasModelList: listed.length > 0,
    modelPrompt: promptOf(provider),
    matchesQuery,
    detail: listed.length > 0 ? pluralize(listed.length, "model") : "Your own model",
  };
}

/**
 * What a layer's picker lists for a search: the connected providers with their models,
 * and the runnable providers still to connect.
 *
 * A search that names a provider keeps all of its models, since the person is looking
 * for that provider. One that names a model keeps only the matching models and drops a
 * provider none of whose models match. The provider the layer already uses leads the
 * connected list, so the check sits where the eye lands.
 */
export function pickerView(
  kind: StackKind,
  connectedProviders: readonly string[],
  query: string,
  selected: LayerChoice,
): PickerView {
  const needle = query.trim().toLowerCase();
  const connected = new Set(connectedProviders);
  const connectedOnes: PickerProvider[] = [];
  const notConnectedOnes: PickerProvider[] = [];

  for (const provider of runnableProviders(kind)) {
    const matchesQuery =
      needle === "" ||
      provider.name.toLowerCase().includes(needle) ||
      provider.id.toLowerCase().includes(needle);
    const modelFilter = (model: string): boolean =>
      matchesQuery || model.toLowerCase().includes(needle);
    const described = describeProvider(kind, provider, selected, matchesQuery, modelFilter);
    const isListed = matchesQuery || described.models.length > 0;
    if (!isListed) continue;
    if (isProviderConnected(provider, connected)) connectedOnes.push(described);
    else notConnectedOnes.push(described);
  }

  const leading = connectedOnes.filter((provider) => provider.id === selected.provider);
  const rest = connectedOnes.filter((provider) => provider.id !== selected.provider);
  return { connected: [...leading, ...rest], notConnected: notConnectedOnes };
}

/**
 * The fields a provider's credential holds. A credential is stored once per provider id,
 * so two layers share a key only when they ask for the same fields: OpenAI's three do,
 * while Google's speech layers ask for a service account and its model layer for an API key.
 */
function credentialSignature(provider: Provider): string {
  return provider.credentials
    .map((field) => field.key)
    .toSorted()
    .join(",");
}

/**
 * The layers that the credential for a provider's `kind` entry also serves, in layer
 * order: what connecting it adds to the lists. Empty for a provider that is not runnable
 * for that layer.
 */
export function layersConnectedBy(providerId: string, kind: StackKind): readonly StackKind[] {
  const entry = runnableProviders(kind).find((provider) => provider.id === providerId);
  if (entry === undefined) return [];
  const signature = credentialSignature(entry);
  return STACK_KINDS.filter((other) =>
    runnableProviders(other).some(
      (provider) => provider.id === providerId && credentialSignature(provider) === signature,
    ),
  );
}

/** A provider the connect sheet offers: one key that adds `serves` to the lists. */
export type ConnectChoice = {
  readonly providerId: string;
  readonly name: string;
  /** The layer whose fields the form asks for. */
  readonly kind: StackKind;
  readonly serves: readonly StackKind[];
};

/**
 * The providers still to connect, for the sheet's list: those serving the most layers
 * first, since one key that covers all three is the quickest way to a working stack, then
 * in registry order. `kind` narrows the list to providers that serve that layer. A provider
 * whose layers need different keys appears once per key, so the form asks for the right one.
 */
export function connectChoices(
  connectedProviders: readonly string[],
  kind: StackKind | null,
): readonly ConnectChoice[] {
  const connected = new Set(connectedProviders);
  const seen = new Set<string>();
  const choices: ConnectChoice[] = [];
  for (const layer of STACK_KINDS) {
    for (const provider of runnableProviders(layer)) {
      if (isProviderConnected(provider, connected)) continue;
      const key = `${provider.id}:${credentialSignature(provider)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const serves = layersConnectedBy(provider.id, layer);
      if (kind !== null && !serves.includes(kind)) continue;
      choices.push({
        providerId: provider.id,
        name: provider.name,
        kind: kind !== null && serves.includes(kind) ? kind : layer,
        serves,
      });
    }
  }
  return choices.toSorted((first, second) => second.serves.length - first.serves.length);
}

/**
 * The entry whose fields connecting `providerId` asks for: the `preferredKind` one when
 * the provider serves that layer, else the first layer it serves. Null for a provider that
 * is not runnable for any layer.
 */
export function connectTarget(
  providerId: string,
  preferredKind: StackKind | null,
): { readonly kind: StackKind; readonly provider: Provider } | null {
  const order =
    preferredKind === null
      ? STACK_KINDS
      : [preferredKind, ...STACK_KINDS.filter((kind) => kind !== preferredKind)];
  for (const kind of order) {
    const provider = runnableProviders(kind).find((entry) => entry.id === providerId);
    if (provider !== undefined) return { kind, provider };
  }
  return null;
}

/**
 * The stack after a provider is connected: the layer the person was choosing for moves to
 * it, and any layer still left on a provider that is not connected takes the best of what
 * the workspace now holds, so connecting the first provider fills the whole stack in.
 * Layers already on a connected provider are left alone.
 */
export function stackAfterConnecting(
  current: StackSlots,
  connectedProviders: readonly string[],
  language: string,
  connecting: { readonly providerId: string; readonly kind: StackKind | null },
): StackSlots {
  const chosen = chooseSetupProviders(connectedProviders, language);
  let next = current;
  if (connecting.kind !== null) {
    const model = startingModel(connecting.kind, connecting.providerId);
    if (
      model !== null &&
      runnableProviders(connecting.kind).some((p) => p.id === connecting.providerId)
    ) {
      next = { ...next, [connecting.kind]: { provider: connecting.providerId, model } };
    }
  }
  for (const kind of STACK_KINDS) {
    const fill = chosen[kind];
    if (fill !== null && slotStatus(kind, next[kind], connectedProviders) !== "connected") {
      next = { ...next, [kind]: fill };
    }
  }
  return next;
}
