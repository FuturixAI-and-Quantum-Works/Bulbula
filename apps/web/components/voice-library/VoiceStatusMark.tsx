import { BarVisualizer, Row, ShimmeringText, Text, type PlayButtonState } from "@voxai/ui";

/**
 * What a voice is doing right now, in words, beside the play control.
 *
 * Moving bars and saffron alone would leave the state to colour and motion, so the word
 * comes with them: "Playing", "Paused", "Generating". Idle says nothing.
 */

export type VoiceStatusMarkProps = {
  status: PlayButtonState;
};

export function VoiceStatusMark({ status }: VoiceStatusMarkProps) {
  switch (status) {
    case "idle":
      return null;
    case "loading":
      return (
        <Text as="span" size="xs" role="status" className="shrink-0">
          <ShimmeringText>Generating…</ShimmeringText>
        </Text>
      );
    case "playing":
      return (
        <Row as="span" gap="sm" wrap={false} className="shrink-0">
          <BarVisualizer active />
          <Text as="span" size="xs" weight="medium" tone="voice">
            Playing
          </Text>
        </Row>
      );
    case "paused":
      return (
        <Row as="span" gap="sm" wrap={false} className="shrink-0">
          <BarVisualizer active={false} />
          <Text as="span" size="xs" weight="medium" tone="voice">
            Paused
          </Text>
        </Row>
      );
  }
}
