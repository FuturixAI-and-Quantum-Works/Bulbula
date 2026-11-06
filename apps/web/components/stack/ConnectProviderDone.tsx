import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { Callout, Icon, Row, RowList, Stack, Status, Text } from "@voxai/ui";
import { startingModel } from "../../lib/agent-setup";
import { STACK_LAYER_COPY, type StackKind } from "../../lib/stack-layers";
import { LAYER_GLYPH } from "./layer-glyphs";

/**
 * What the sheet shows once a provider is connected: that it worked, and which lists it
 * now appears in, each with the model a layer would start on.
 *
 * A key that cannot be probed is still connected, and says so in the note, rather than
 * claiming a check that did not happen.
 */

export type ConnectProviderDoneProps = {
  providerId: string;
  providerName: string;
  /** The layers the new key adds the provider to. */
  layers: readonly StackKind[];
  /** Why the key could not be tested, when it could not. */
  note: string | null;
};

export function ConnectProviderDone({
  providerId,
  providerName,
  layers,
  note,
}: ConnectProviderDoneProps) {
  return (
    <Stack gap="xl">
      <Callout
        tone="success"
        title={`${providerName} is connected`}
        icon={<Icon icon={CheckmarkCircle02Icon} />}
        live
      >
        {note ?? "Its models are now in your lists."}
      </Callout>
      <Stack gap="sm">
        <Text size="sm" weight="medium" tone="muted">
          What this adds
        </Text>
        <RowList label={`What connecting ${providerName} adds`}>
          {layers.map((layer) => (
            <Row key={layer} as="li" gap="md" align="center" className="px-4 py-3">
              <Text as="span" tone="subtle">
                <Icon icon={LAYER_GLYPH[layer]} size="md" />
              </Text>
              <Stack gap="none" grow>
                <Text as="span" weight="medium">
                  {startingModel(layer, providerId) ?? "Your own model"}
                </Text>
                <Text as="span" size="xs" tone="subtle">
                  {STACK_LAYER_COPY[layer].noun}
                </Text>
              </Stack>
              <Status tone="success" size="sm">
                Ready
              </Status>
            </Row>
          ))}
        </RowList>
      </Stack>
    </Stack>
  );
}
