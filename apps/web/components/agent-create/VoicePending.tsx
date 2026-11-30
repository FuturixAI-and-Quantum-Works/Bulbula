import { Row, Stack, Text, VoiceAvatar } from "@voxai/ui";

/**
 * The voice row while no speech provider is connected: there is nothing to play yet, so it
 * says what unlocks the voices rather than offering a library that is empty. The same shape
 * as the row that replaces it, so connecting a provider changes the words and not the layout.
 */
export function VoicePending() {
  return (
    <Row gap="md" align="center" wrap={false}>
      <VoiceAvatar seed="no voice yet" size="md" />
      <Stack gap="none" grow className="min-w-0">
        <Text size="sm" weight="medium">
          No voice yet
        </Text>
        <Text size="sm" tone="subtle">
          Connect a speech provider below to hear its voices.
        </Text>
      </Stack>
    </Row>
  );
}
