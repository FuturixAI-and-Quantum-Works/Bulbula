import { Card, Row, Stack, Text, VoiceAvatar } from "@voxai/ui";

/**
 * What the voice card says while no speech provider is connected: there is nothing to play
 * yet, so it says what unlocks the voices rather than offering a library that is empty.
 */
export function VoicePending() {
  return (
    <Card variant="sunken" padding="md">
      <Row gap="lg" align="center">
        <VoiceAvatar seed="no voice yet" size="lg" />
        <Stack gap="xs" grow className="basis-56">
          <Text weight="medium">No voice yet</Text>
          <Text size="sm" tone="muted">
            Connect a speech provider, then press play to hear each voice say your first line.
          </Text>
        </Stack>
      </Row>
    </Card>
  );
}
