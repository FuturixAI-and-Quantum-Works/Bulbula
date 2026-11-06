import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Button, Card, Heading, Icon, Row, Stack, Text, VoiceAvatar } from "@voxai/ui";

/**
 * What the voice card says before any voice is chosen.
 *
 * An agent with no voice cannot take a call, so an empty card would be a dead end. It is an
 * invitation instead: the way in is the button, and the four voices under it are already
 * there to press play on.
 */

export type ChooseVoicePromptProps = {
  onBrowse: () => void;
};

export function ChooseVoicePrompt({ onBrowse }: ChooseVoicePromptProps) {
  return (
    <Card variant="sunken" padding="md">
      <Row gap="lg">
        <VoiceAvatar seed="choose a voice" size="lg" />
        <Stack gap="xs" grow className="basis-56">
          <Heading level={3} size="md">
            Choose how your agent sounds
          </Heading>
          <Text size="sm" tone="muted">
            Press play on a voice below to hear it say your first line, or browse them all.
          </Text>
        </Stack>
        <Button variant="primary" endIcon={<Icon icon={ArrowRight01Icon} />} onClick={onBrowse}>
          Browse voices
        </Button>
      </Row>
    </Card>
  );
}
