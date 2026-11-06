import { MonogramTile, PickerOption, Row, Stack, Text } from "@voxai/ui";
import type { LayerChoice } from "../../lib/agent-setup";
import type { PickerProvider } from "../../lib/stack-layers";
import { StackPickerModelId } from "./StackPickerModelId";

/**
 * One connected provider in a picker: its name, the models it offers, and a way to type
 * one it does not list. Each provider's models are a listbox of their own, so a screen
 * reader names the provider and counts its options.
 */

export type StackPickerGroupProps = {
  provider: PickerProvider;
  /** What the layer uses now. */
  value: LayerChoice;
  onSelect: (choice: LayerChoice) => void;
};

export function StackPickerGroup({ provider, value, onSelect }: StackPickerGroupProps) {
  const current = value.provider === provider.id ? value.model : "";

  return (
    <Stack gap="xs">
      <Row gap="sm" align="center" aria-hidden="true" className="px-2 pt-2">
        <MonogramTile name={provider.name} size="sm" />
        <Text as="span" size="xs" weight="medium" tone="muted">
          {provider.name}
        </Text>
      </Row>
      {provider.models.length === 0 ? null : (
        <Stack role="listbox" aria-label={`${provider.name} models`} gap="none">
          {provider.models.map((model) => (
            <PickerOption
              key={model.id}
              selected={model.isSelected}
              note={model.isSuggested ? "Suggested" : undefined}
              onSelect={() => onSelect({ provider: provider.id, model: model.id })}
            >
              {model.id}
            </PickerOption>
          ))}
        </Stack>
      )}
      {provider.matchesQuery ? (
        <StackPickerModelId
          provider={provider}
          current={current}
          onUse={(model) => onSelect({ provider: provider.id, model })}
        />
      ) : null}
    </Stack>
  );
}
