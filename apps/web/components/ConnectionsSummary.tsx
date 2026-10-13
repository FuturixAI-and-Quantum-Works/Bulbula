import { Card, Row, Stack, Status, Text } from "@voxai/ui";
import { LAYERS, type ConnectionItem } from "../lib/connections";

/**
 * Whether a call can be placed yet, one dot per layer.
 *
 * A call needs one of each layer, so the answer is four booleans and not a count of
 * providers. A layer is ready when any provider in it is connected. This says
 * "connected", not "working": a key nobody has tested still counts, and the row for it
 * says it is untested.
 */

export type ConnectionsSummaryProps = {
  items: readonly ConnectionItem[];
};

export function ConnectionsSummary({ items }: ConnectionsSummaryProps) {
  const layers = LAYERS.map((layer) => {
    const connected = items.filter((item) => item.kind === layer.kind && item.isConnected);
    return { layer, connected };
  });
  const readyCount = layers.filter((entry) => entry.connected.length > 0).length;
  const isComplete = readyCount === layers.length;

  return (
    <Card variant="sunken" padding="md">
      <Stack gap="sm">
        <Text size="sm" weight="medium">
          {isComplete
            ? "Every layer a call needs is connected."
            : `${readyCount} of ${layers.length} layers a call needs are connected.`}
        </Text>
        <Row gap="xl" align="center">
          {layers.map(({ layer, connected }) => (
            // The word carries the state as well as the dot, so it survives without colour.
            <Status key={layer.kind} size="sm" tone={connected.length > 0 ? "success" : "neutral"}>
              {layer.short}: {connected.length > 0 ? `${connected.length} connected` : "none yet"}
            </Status>
          ))}
        </Row>
      </Stack>
    </Card>
  );
}
