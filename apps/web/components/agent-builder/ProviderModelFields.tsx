"use client";

import { findProvider, providers, type Provider, type ProviderKind } from "@voxai/core";
import { Field, Select } from "@voxai/ui";

/**
 * The provider picker and its model picker, driven by the registry.
 *
 * Shared by the Transcriber, Model, and Voice tabs, because all three express the
 * same relationship: a provider is chosen, and the model list follows from it. The
 * lists come from `@voxai/core`'s registry rather than being written here, which is
 * the whole point — a hardcoded model list is selectable in the UI and rejected by
 * the API the moment the registry gains an entry, and keeping two copies in step by
 * hand is what the registry's own comment warns about.
 *
 * Changing the provider resets the model, and that is deliberate rather than
 * incidental. A model id is only meaningful to the provider that serves it, so
 * carrying `nova-3` across to ElevenLabs would produce a config that saves cleanly
 * and fails on the first call. The reset picks the new provider's first model, which
 * the registry orders with the recommended one first.
 */

export type ProviderModelFieldsProps = {
  /** Which half of the registry to offer. */
  kind: ProviderKind;
  provider: string;
  model: string;
  /**
   * Called with both values, because they change together: a provider change
   * carries a new model with it, and emitting two separate patches would let a
   * render happen between them with a model the provider does not serve.
   */
  onChange: (next: { provider: string; model: string }) => void;
  providerLabel: string;
  providerHint: string;
  modelLabel: string;
  modelHint: string;
  providerError?: string | undefined;
  modelError?: string | undefined;
};

export function ProviderModelFields({
  kind,
  provider,
  model,
  onChange,
  providerLabel,
  providerHint,
  modelLabel,
  modelHint,
  providerError,
  modelError,
}: ProviderModelFieldsProps) {
  /*
    Runnable providers only, plus the stored one when it is not. A config saved before
    the catalogue said which providers run still has to display what it names, or the
    select would show the first option and misreport the agent; the server rejects
    saving it until the user picks a runnable one.
  */
  const catalogue: readonly Provider[] = providers[kind];
  const options = catalogue.filter((entry) => entry.runnable || entry.id === provider);
  const selected = findProvider(kind, provider);

  /*
    The models to offer.

    `findProvider` returns undefined rather than throwing for an id we no longer
    ship, which happens when a stored config references a provider that has since
    been removed. Falling back to an empty list keeps the page rendering and lets the
    server's validation error explain the problem, rather than crashing the builder
    on a config the user needs to see in order to fix.
  */
  const models = selected !== undefined && "models" in selected ? selected.models : [];

  /**
   * Whether the stored model is absent from the provider's list.
   *
   * It is offered anyway, as its own option. The registry's model lists are a
   * starting point rather than a constraint — providers ship models weekly and
   * `modelIdSchema` accepts any non-empty string — so a model we do not list yet is
   * a value the user may be entirely right about. Dropping it from the select would
   * silently rewrite their config on the next save.
   */
  const isUnlisted = model !== "" && !models.includes(model);

  return (
    <>
      <Field label={providerLabel} hint={providerHint} required error={providerError}>
        {(control) => (
          <Select
            {...control}
            value={provider}
            onChange={(event) => {
              const nextProvider = event.target.value;
              const nextEntry = findProvider(kind, nextProvider);
              const nextModels =
                nextEntry !== undefined && "models" in nextEntry ? nextEntry.models : [];
              // The first model rather than an empty string: the registry lists the
              // recommended one first, and a provider with no model selected cannot
              // be saved.
              onChange({ provider: nextProvider, model: nextModels[0] ?? "" });
            }}
          >
            {options.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.runnable ? entry.name : `${entry.name} (coming soon)`}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label={modelLabel} hint={modelHint} required error={modelError}>
        {(control) => (
          <Select
            {...control}
            value={model}
            /*
              Always a definite string rather than a conditional `undefined`. Under
              `exactOptionalPropertyTypes` an explicit `undefined` is not the same as
              an absent prop and `Select` rejects it, and the conditional-spread
              workaround is banned by `anti-slop/no-conditional-empty-object-spread`.
              The option is hidden whenever a real model is selected, so stating it
              unconditionally costs nothing — and an OpenAI-compatible endpoint ships
              no model list at all, where the empty select needs to say why.
            */
            placeholder={models.length === 0 && !isUnlisted ? "No models listed" : "Select a model"}
            onChange={(event) => onChange({ provider, model: event.target.value })}
          >
            {models.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
            {isUnlisted ? <option value={model}>{model} (not in our list)</option> : null}
          </Select>
        )}
      </Field>
    </>
  );
}
