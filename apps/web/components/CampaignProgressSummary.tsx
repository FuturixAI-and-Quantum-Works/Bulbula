import { ProgressBar, Row, Stack, Status, Text } from "@voxai/ui";
import type { CampaignProgress, CampaignStatus } from "@voxai/core";
import { progressParts } from "../lib/campaign-progress";

/**
 * A campaign's progress as one large bar plus a legend written beneath it.
 *
 * ## Why the legend is not optional
 *
 * A stacked bar distinguishes its parts by fill, which fails for a colorblind user and
 * in greyscale. So the counts are always written out under it, each with the same dot
 * the bar uses. The bar is the summary on top of the numbers, not a replacement for
 * them. `AGENTS.md` §8.
 *
 * The parts come from `progressParts`, the function the list row draws its bar from, so
 * a contact never sits in one segment here and another there.
 *
 * ## The honesty requirement
 *
 * A paused campaign mid-dial has to say so. The bar alone cannot: a paused campaign
 * and a running one with the same counts draw identically, and "3 calling now" on a
 * campaign nobody is working reads as activity that is not happening. So a paused or
 * stopped campaign gets an explicit clause about what those in-flight calls are, which
 * is the difference between a progress bar and a progress bar you can trust.
 */

export type CampaignProgressSummaryProps = {
  progress: CampaignProgress;
  /**
   * Needed to describe the in-flight calls honestly. Progress is the same shape
   * whatever the status; what it *means* is not.
   */
  status: CampaignStatus;
};

export function CampaignProgressSummary({ progress, status }: CampaignProgressSummaryProps) {
  const parts = progressParts(progress, status);
  // A stopped campaign has turned what was left into the amber "never called" part, so
  // only the others are waiting.
  const waiting = status === "aborted" ? 0 : progress.pending;

  /**
   * What the in-flight calls mean given the status.
   *
   * The honesty clause. A paused campaign still has calls at the carrier. Pausing
   * stops new dials, it cannot recall a ringing phone, and saying nothing would let
   * the reader assume the campaign is working through its list.
   */
  const inFlightNote =
    progress.dialing === 0 || status === "running"
      ? null
      : status === "paused"
        ? `Paused, but ${progress.dialing} ${progress.dialing === 1 ? "call is" : "calls are"} still in flight and will finish.`
        : `${progress.dialing} ${progress.dialing === 1 ? "call was" : "calls were"} in flight when this stopped, and will finish.`;

  return (
    <Stack gap="sm">
      <ProgressBar segments={parts} total={progress.total} label="Campaign progress" size="lg" />

      {/* A wrapping row: these are a handful of short pairs and they reflow on a phone. */}
      <Row gap="lg" align="center" className="gap-y-2">
        {parts.map((part) =>
          part.value === 0 ? null : (
            <Status key={part.key} tone={part.tone} size="sm" pulse={part.active}>
              <Text as="span" size="xs" weight="semibold" mono tabular>
                {part.value.toLocaleString("en-US")}
              </Text>{" "}
              <Text as="span" size="xs" tone="muted">
                {part.label}
              </Text>
            </Status>
          ),
        )}
        {waiting === 0 ? null : (
          <Status tone="neutral" size="sm">
            <Text as="span" size="xs" weight="semibold" mono tabular>
              {waiting.toLocaleString("en-US")}
            </Text>{" "}
            <Text as="span" size="xs" tone="muted">
              still to call
            </Text>
          </Status>
        )}
      </Row>

      {inFlightNote === null ? null : (
        <Text size="xs" tone="warning">
          {inFlightNote}
        </Text>
      )}
    </Stack>
  );
}
