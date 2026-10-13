import { Badge, ProgressBar, Row, Stack, Text, type ProgressSegment } from "@voxai/ui";
import type { CampaignProgress, CampaignStatus } from "@voxai/core";
import { contactStatusPresentation } from "../lib/campaign-status";

/**
 * A campaign's progress as one bar plus a legend.
 *
 * ## Why the legend is not optional
 *
 * A stacked bar distinguishes its parts by fill, which fails for a colorblind user and
 * in greyscale. So the counts are always written out beside it — the bar is the
 * summary on top of the numbers, not a replacement for them. `AGENTS.md` §8.
 *
 * ## The honesty requirement
 *
 * A paused campaign mid-dial has to say so. The bar alone cannot: a paused campaign
 * and a running one with the same counts draw identically, and "3 dialling" on a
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
  /** Hides the legend, for a dense list row where the figures sit in their own columns. */
  hideLegend?: boolean;
};

export function CampaignProgressSummary({
  progress,
  status,
  hideLegend = false,
}: CampaignProgressSummaryProps) {
  /*
    Segment order follows the contact lifecycle rather than size: reached, dialling,
    not reached, skipped, and whatever is left stays as empty track. A bar whose
    segments reorder as the numbers change is one the eye cannot track between
    refreshes.
  */
  const segments: readonly ProgressSegment[] = [
    { value: progress.done, label: "reached", tone: "success" },
    {
      value: progress.dialing,
      label: "dialling",
      tone: "accent",
      // Only animate when calls are genuinely in flight. A pulsing segment on a
      // paused campaign claims activity that has stopped.
      active: status === "running",
    },
    { value: progress.failed, label: "not reached", tone: "danger" },
    { value: progress.skipped, label: "skipped", tone: "warning" },
  ];

  const remaining = progress.pending;

  /**
   * What the in-flight calls mean given the status.
   *
   * The honesty clause. A paused campaign still has calls at the carrier — pausing
   * stops new dials, it cannot recall a ringing phone — and saying nothing would let
   * the reader assume the campaign is working through its list.
   */
  const inFlightNote =
    progress.dialing === 0
      ? null
      : status === "running"
        ? null
        : status === "paused"
          ? `Paused, but ${progress.dialing} ${progress.dialing === 1 ? "call is" : "calls are"} still in flight and will finish.`
          : `${progress.dialing} ${progress.dialing === 1 ? "call was" : "calls were"} in flight when this stopped, and will finish.`;

  return (
    <Stack gap="sm">
      <ProgressBar
        segments={segments}
        total={progress.total}
        label="Campaign progress"
        size={hideLegend ? "sm" : "md"}
      />

      {hideLegend ? null : (
        // A wrapping row rather than a grid: these are four short pairs and they
        // should reflow on a phone rather than get their own columns.
        <Row gap="lg" align="center" className="gap-y-2">
          {segments.map((segment) =>
            segment.value === 0 ? null : (
              <Row key={segment.label} gap="xs" align="center" wrap={false}>
                <Text size="sm" weight="medium" tabular>
                  {segment.value.toLocaleString("en-US")}
                </Text>
                <Text size="sm" tone="muted">
                  {segment.label}
                </Text>
              </Row>
            ),
          )}
          {remaining === 0 ? null : (
            <Row gap="xs" align="center" wrap={false}>
              <Text size="sm" weight="medium" tabular>
                {remaining.toLocaleString("en-US")}
              </Text>
              <Text size="sm" tone="muted">
                {/*
                  "to go" rather than "waiting": on a stopped campaign nothing is
                  waiting, and the count is what was left when it stopped.
                */}
                {status === "aborted" ? "never called" : "to go"}
              </Text>
            </Row>
          )}
        </Row>
      )}

      {inFlightNote === null ? null : (
        <Text size="xs" tone="warning">
          {inFlightNote}
        </Text>
      )}
    </Stack>
  );
}

/**
 * A contact's state as a badge.
 *
 * Here rather than in `campaign-status.ts` because that module is data and this is
 * markup, and a page importing the presentation table should not also have to know how
 * to render it.
 */
export function ContactStatusBadge({ status }: { status: keyof typeof contactStatusPresentation }) {
  const presentation = contactStatusPresentation[status];
  return (
    <Badge tone={presentation.tone} size="sm">
      {presentation.label}
    </Badge>
  );
}
