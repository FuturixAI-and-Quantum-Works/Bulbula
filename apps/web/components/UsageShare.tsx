import { ProgressBar, Row, Text } from "@voxai/ui";
import { shareFraction, shareOf } from "../lib/usage-format";

/**
 * A part's share of a whole as a thin track and a percentage, for the usage tables and
 * the provider rows. The percentage is the reading; the track is the glance.
 */

export type UsageShareProps = {
  part: number;
  total: number;
  /** What is shared, for the track's accessible name: "Share of minutes". */
  label: string;
};

export function UsageShare({ part, total, label }: UsageShareProps) {
  return (
    <Row gap="sm" align="center" wrap={false}>
      <ProgressBar
        size="sm"
        label={label}
        total={1}
        segments={[{ value: shareFraction(part, total), label, tone: "neutral" }]}
        className="min-w-10 flex-1"
      />
      <Text as="span" size="data" mono className="w-11 shrink-0 text-end">
        {shareOf(part, total)}%
      </Text>
    </Row>
  );
}
