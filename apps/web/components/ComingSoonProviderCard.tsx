import { Clock01Icon } from "@hugeicons/core-free-icons";
import { Badge, Card, Heading, Icon, Row, Stack, Text } from "@voxai/ui";

export type ComingSoonProviderCardProps = {
  /** Display name from the registry. */
  name: string;
};

/**
 * A catalogue provider that VoxAI cannot run a call on yet.
 *
 * No Connect button and no credential form. Connecting one used to verify green and
 * then fail every call, so the card names the provider only, which tells someone
 * looking for it that it is planned.
 */
export function ComingSoonProviderCard({ name }: ComingSoonProviderCardProps) {
  return (
    <Card as="article" elevation="flat" className="min-w-0">
      <Stack gap="xs">
        <Row gap="sm" align="center" className="min-w-0">
          <Heading level={3} size="sm" className="min-w-0">
            {name}
          </Heading>
          <Badge tone="neutral" size="sm" startIcon={<Icon icon={Clock01Icon} size="xs" />}>
            Coming soon
          </Badge>
        </Row>
        <Text size="xs" tone="subtle">
          Agents cannot use this provider until VoxAI ships its adapter.
        </Text>
      </Stack>
    </Card>
  );
}
