import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Button, Icon, MonogramTile, Row, RowList, Stack, Text } from "@voxai/ui";
import { joinNames } from "../../lib/connections";
import { STACK_LAYER_COPY, type ConnectChoice } from "../../lib/stack-layers";

/**
 * The providers still to connect, as rows, for a sheet opened without a provider in mind.
 * Each says what one key adds, so the person can pick the one that covers what is missing.
 */

export type ConnectProviderChooserProps = {
  choices: readonly ConnectChoice[];
  onChoose: (choice: ConnectChoice) => void;
};

export function ConnectProviderChooser({ choices, onChoose }: ConnectProviderChooserProps) {
  if (choices.length === 0) {
    return (
      <Text size="sm" tone="muted" role="status">
        Every provider Bulbula can run for this is already connected.
      </Text>
    );
  }

  return (
    <RowList label="Providers to connect">
      {choices.map((choice) => (
        <Row
          as="li"
          key={`${choice.providerId}:${choice.kind}`}
          gap="md"
          align="center"
          wrap={false}
          className="px-4 py-3"
        >
          <MonogramTile name={choice.name} />
          <Stack gap="none" grow className="min-w-0">
            <Text as="span" weight="medium">
              {choice.name}
            </Text>
            <Text as="span" size="xs" tone="subtle">
              {joinNames(choice.serves.map((layer) => STACK_LAYER_COPY[layer].noun))}
            </Text>
          </Stack>
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Connect ${choice.name}`}
            startIcon={<Icon icon={PlugSocketIcon} />}
            onClick={() => onChoose(choice)}
          >
            Connect
          </Button>
        </Row>
      ))}
    </RowList>
  );
}
