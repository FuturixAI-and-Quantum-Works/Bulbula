import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Button, Card, Icon, IconTile, Row, RuleList, Stack, Text } from "@voxai/ui";
import { STACK_KINDS } from "../../lib/stack-layers";
import { StackSlotRow } from "./StackSlotRow";

/**
 * The Stack card when no connected provider can serve any layer: the three layers as rows
 * with nothing chosen, and one action that opens the connect sheet.
 *
 * The rows carry no Connect buttons of their own. Three buttons that all open the same list
 * would say "three separate jobs" where there is one: connect a provider.
 */

export type StackNoProvidersProps = {
  onConnect: () => void;
};

const NOT_CHOSEN = { provider: "", model: "" } as const;

export function StackNoProviders({ onConnect }: StackNoProvidersProps) {
  return (
    <Stack gap="xl">
      <RuleList label="Your agent's speech, model and voice">
        {STACK_KINDS.map((kind) => (
          <StackSlotRow
            key={kind}
            kind={kind}
            value={NOT_CHOSEN}
            connectedProviders={[]}
            isServed={false}
            onSelect={() => undefined}
          />
        ))}
      </RuleList>

      <Card variant="sunken" padding="md">
        <Row gap="lg" align="center">
          <IconTile>
            <Icon icon={PlugSocketIcon} size="md" />
          </IconTile>
          <Stack gap="xs" grow className="basis-56">
            <Text weight="medium">
              Connect a provider to choose how your agent hears, thinks and speaks
            </Text>
            <Text size="sm" tone="subtle">
              You need a key from a speech and language provider. Sarvam and OpenAI each cover all
              three.
            </Text>
          </Stack>
          <Button variant="primary" startIcon={<Icon icon={PlugSocketIcon} />} onClick={onConnect}>
            Connect a provider
          </Button>
        </Row>
      </Card>
    </Stack>
  );
}
