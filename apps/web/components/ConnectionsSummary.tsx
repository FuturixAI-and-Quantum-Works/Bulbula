import { Card, Row, Stack, Status, Text } from "@voxai/ui";
import { layerCoverage, type ConnectionItem } from "../lib/connections";

/**
 * Whether a call can be placed yet, one dot per layer.
 *
 * A call needs one of each required layer, so the answer is booleans and not a count of
 * providers. A layer is ready when any provider in it is connected. This says
 * "connected", not "working": a key nobody has tested still counts, and the row for it
 * says it is untested.
 *
 * Knowledge is listed but marked optional and left out of the count: the built-in store
 * needs no account, so a workspace without a hosted one is not incomplete.
 */

export type ConnectionsSummaryProps = {
  items: readonly ConnectionItem[];
};

export function ConnectionsSummary({ items }: ConnectionsSummaryProps) {
  const { layers, readyCount, requiredCount, isComplete } = layerCoverage(items);

  return (
    <Card variant="sunken" padding="md">
      <Stack gap="sm">
        <Text size="sm" weight="medium">
          {isComplete
            ? "Every layer a call needs is connected."
            : `${readyCount} of ${requiredCount} layers a call needs are connected.`}
        </Text>
        <Row gap="xl" align="center">
          {layers.map(({ layer, connectedCount }) => (
            // The word carries the state as well as the dot, so it survives without colour.
            <Status key={layer.kind} size="sm" tone={connectedCount > 0 ? "success" : "neutral"}>
              {layer.short}
              {layer.isRequired ? "" : " (optional)"}:{" "}
              {connectedCount > 0
                ? `${connectedCount} connected`
                : layer.isRequired
                  ? "none yet"
                  : "built-in only"}
            </Status>
          ))}
        </Row>
      </Stack>
    </Card>
  );
}
