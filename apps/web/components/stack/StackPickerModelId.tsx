"use client";

import { useState } from "react";
import { Button, Field, Form, Input } from "@voxai/ui";
import type { PickerProvider } from "../../lib/stack-layers";

/**
 * Typing a model id for a provider, where the list cannot hold it.
 *
 * A provider with no model list (a self-hosted server, an Azure deployment) is chosen by
 * typing the id its own side knows, so the field is shown straight away with the
 * registry's own words for it. For a provider with a list, the same field sits behind
 * "Another model", because providers ship models faster than the registry lists them and a
 * model it omits is still one the person may be right about.
 */

export type StackPickerModelIdProps = {
  provider: PickerProvider;
  /** The model the layer uses now, when it is on this provider. */
  current: string;
  onUse: (model: string) => void;
};

export function StackPickerModelId({ provider, current, onUse }: StackPickerModelIdProps) {
  const [isEntering, setIsEntering] = useState(!provider.hasModelList);
  const [model, setModel] = useState(current);
  const trimmed = model.trim();

  if (!isEntering) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="ms-6 self-start"
        onClick={() => setIsEntering(true)}
      >
        Another model
      </Button>
    );
  }

  return (
    <Form onSubmit={() => onUse(trimmed)} className="gap-3 pb-2 pe-2 ps-10">
      <Field
        label={provider.modelPrompt?.label ?? "Model id"}
        hint={provider.modelPrompt?.hint ?? "Exactly as the provider names it."}
      >
        {(control) => (
          <Input
            {...control}
            size="sm"
            value={model}
            placeholder={provider.modelPrompt?.placeholder ?? ""}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setModel(event.target.value)}
          />
        )}
      </Field>
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={trimmed === ""}
        className="self-start"
      >
        Use this model
      </Button>
    </Form>
  );
}
