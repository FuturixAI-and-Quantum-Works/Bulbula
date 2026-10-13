import { CopyField, Stack, Text } from "@voxai/ui";
import type { ImportableCarrier } from "../lib/number-routing";

/**
 * What to change in a carrier's own console so its calls reach this install.
 *
 * The Exotel secret is never printed: the URL carries a placeholder, because the
 * secret was shown once when the carrier was connected and this page cannot read it back.
 */
export function CarrierSetupInstructions({ carrier }: { carrier: ImportableCarrier }) {
  if (carrier.id === "exotel") {
    return (
      <Stack gap="md">
        <Text size="sm">In your Exotel flow, add a Voicebot applet and set its URL to this.</Text>
        <CopyField
          label="Voicebot applet URL"
          value={`${carrier.incomingUrl}?secret=<your webhook secret>`}
        />
        <Text size="sm" tone="muted">
          Replace the placeholder with the webhook secret you saved when you connected Exotel. Then
          point the number at that flow.
        </Text>
      </Stack>
    );
  }

  if (carrier.id === "vonage") {
    return (
      <Stack gap="md">
        <Text size="sm">
          In your Vonage application, set both URLs below with the method POST. Then link the number
          to that application.
        </Text>
        <CopyField label="Answer URL" value={carrier.incomingUrl} />
        <CopyField label="Event URL" value={carrier.statusUrl} />
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      <Text size="sm">In {carrier.name}, set the number's incoming call URL to this address.</Text>
      <CopyField label="Incoming call URL" value={carrier.incomingUrl} />
    </Stack>
  );
}
