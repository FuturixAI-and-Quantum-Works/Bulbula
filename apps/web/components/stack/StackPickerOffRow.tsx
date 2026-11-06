import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Button, Icon, MonogramTile, Row, Stack, Text } from "@voxai/ui";
import type { PickerProvider } from "../../lib/stack-layers";

/**
 * A provider in a picker that is not connected yet: named, quieter than the rest, with a
 * small Connect button. Its models are not listed, because none can be chosen until a key
 * is added.
 */

export type StackPickerOffRowProps = {
  provider: PickerProvider;
  onConnect: (providerId: string) => void;
};

export function StackPickerOffRow({ provider, onConnect }: StackPickerOffRowProps) {
  return (
    <Row as="li" gap="md" align="center" wrap={false} className="px-2 py-1">
      <MonogramTile name={provider.name} size="sm" dimmed />
      <Stack gap="none" grow>
        <Text as="span" size="sm" tone="subtle">
          {provider.name}
        </Text>
        <Text as="span" size="xs" tone="subtle">
          {provider.detail}
        </Text>
      </Stack>
      <Button
        variant="secondary"
        size="sm"
        aria-label={`Connect ${provider.name}`}
        startIcon={<Icon icon={PlugSocketIcon} />}
        onClick={() => onConnect(provider.id)}
      >
        Connect
      </Button>
    </Row>
  );
}
