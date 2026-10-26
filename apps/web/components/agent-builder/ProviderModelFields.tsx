"use client";

import { useState } from "react";
import { findProvider, providers, type Provider, type ProviderKind } from "@voxai/core";
import { Field, Input, Select } from "@voxai/ui";
import { guided } from "../../lib/agent-guidance";
import { ProviderConnectionNote, useConnectedProviders } from "./ProviderConnectionNote";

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
  const connected = useConnectedProviders();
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
  const prompt =
    selected !== undefined && "modelPrompt" in selected ? selected.modelPrompt : undefined;

  /*
    Whether the user is typing a model id rather than picking one.

    The registry's lists are suggestions: providers ship models weekly and
    `modelIdSchema` accepts any non-empty string, so a stored model we do not list is
    a value the user may be right about. It opens in the text field rather than being
    dropped from the select, which would rewrite their config on the next save.

    Derived from the value on every render rather than captured once, so a discard
    or reload that swaps the model underneath still shows the right control. The
    state only covers the moment after "Another model…" is picked, when the id is
    still empty.
  */
  const [choseOwnId, setChoseOwnId] = useState(false);
  const isTypingOwnId = choseOwnId || (model !== "" && !models.includes(model));

  const modelIdInput = (label: string, hint: string, placeholder: string) => (
    <Field {...guided({ label, hint })} required error={modelError}>
      {(control) => (
        <Input
          {...control}
          value={model}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onChange({ provider, model: event.target.value.trim() })}
        />
      )}
    </Field>
  );

  return (
    <>
      <Field
        {...guided({ label: providerLabel, hint: providerHint })}
        required
        error={providerError}
      >
        {(control) => (
          <Select
            {...control}
            value={provider}
            onChange={(event) => {
              const nextProvider = event.target.value;
              const nextEntry = findProvider(kind, nextProvider);
              const nextModels =
                nextEntry !== undefined && "models" in nextEntry ? nextEntry.models : [];
              setChoseOwnId(false);
              // The first model rather than an empty string: the registry lists the
              // recommended one first, and a provider with no model selected cannot
              // be saved.
              onChange({ provider: nextProvider, model: nextModels[0] ?? "" });
            }}
          >
            {options.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {optionLabel(entry, connected)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <ProviderConnectionNote kind={kind} provider={provider} />

      {models.length === 0 ? (
        // Nothing to suggest, as with a self-hosted server or an Azure deployment, so
        // the id is typed.
        modelIdInput(
          prompt?.label ?? modelLabel,
          prompt?.hint ?? modelHint,
          prompt?.placeholder ?? "",
        )
      ) : (
        <>
          <Field {...guided({ label: modelLabel, hint: modelHint })} required error={modelError}>
            {(control) => (
              <Select
                {...control}
                value={isTypingOwnId ? OWN_MODEL_ID : model}
                placeholder="Select a model"
                onChange={(event) => {
                  const next = event.target.value;
                  setChoseOwnId(next === OWN_MODEL_ID);
                  onChange({ provider, model: next === OWN_MODEL_ID ? "" : next });
                }}
              >
                {models.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry}
                  </option>
                ))}
                <option value={OWN_MODEL_ID}>Another model…</option>
              </Select>
            )}
          </Field>
          {isTypingOwnId ? modelIdInput("Model id", "Exactly as the provider names it.", "") : null}
        </>
      )}
    </>
  );
}

/**
 * A provider's name as the select lists it, saying when it cannot run a call yet.
 *
 * The connection is in the list rather than only in the note under the select, because
 * mixing providers means choosing among them, and a key that is missing should be visible
 * before one is picked, not after.
 */
function optionLabel(entry: Provider, connected: ReadonlySet<string>): string {
  if (!entry.runnable) return `${entry.name} (coming soon)`;
  if (entry.credentials.length > 0 && !connected.has(entry.id)) {
    return `${entry.name} (not connected)`;
  }
  return entry.name;
}

/**
 * The select value standing for "I will type it". Not a valid model id anywhere,
 * since none contains a newline.
 */
const OWN_MODEL_ID = "\n";
