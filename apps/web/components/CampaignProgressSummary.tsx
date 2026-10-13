import {
  ProgressBar,
  Row,
  Stack,
  Status,
  Text,
  type ProgressSegment,
  type StatusTone,
} from "@voxai/ui";
import type { CampaignProgress, CampaignStatus } from "@voxai/core";
import { contactStatusPresentation } from "../lib/campaign-status";

/**
 * A campaign's progress as one bar plus a legend written beside it.
 *
 * ## Why the legend is not optional
 *
 * A stacked bar distinguishes its parts by fill, which fails for a colorblind user and
 * in greyscale. So the counts are always written out under it, each with the same dot
 * the bar uses — the bar is the summary on top of the numbers, not a replacement for
 * them. `AGENTS.md` §8.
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
  /** A thin bar and a one-line legend, for a list row. */
  compact?: boolean;
};

type LegendEntry = ProgressSegment & { readonly dot: StatusTone };

export function CampaignProgressSummary({
  progress,
  status,
  compact = false,
}: CampaignProgressSummaryProps) {
  /*
    Segment order follows the contact lifecycle rather than size: reached, calling,
    not reached, skipped, and whatever is left stays as empty track. A bar whose
    segments reorder as the numbers change is one the eye cannot track between
    refreshes.
  */
  const entries: readonly LegendEntry[] = [
    { value: progress.done, label: "reached", tone: "success", dot: "success" },
    {
      value: progress.dialing,
      label: "calling now",
      tone: "live",
      dot: "live",
      // Only animate when calls are genuinely in flight. A pulsing segment on a
      // paused campaign claims activity that has stopped.
      active: status === "running",
    },
    { value: progress.failed, label: "not reached", tone: "danger", dot: "danger" },
    { value: progress.skipped, label: "skipped", tone: "warning", dot: "warning" },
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
        segments={entries}
        total={progress.total}
        label="Campaign progress"
        size={compact ? "sm" : "md"}
      />

      {/* A wrapping row: these are a handful of short pairs and they reflow on a phone. */}
      <Row gap="lg" align="center" className="gap-y-2">
        {entries.map((entry) =>
          entry.value === 0 ? null : (
            <Status key={entry.label} tone={entry.dot} size="sm" pulse={false}>
              <Text as="span" size="xs" weight="semibold" mono tabular>
                {entry.value.toLocaleString("en-US")}
              </Text>{" "}
              <Text as="span" size="xs" tone="muted">
                {entry.label}
              </Text>
            </Status>
          ),
        )}
        {remaining === 0 ? null : (
          <Status tone="neutral" size="sm">
            <Text as="span" size="xs" weight="semibold" mono tabular>
              {remaining.toLocaleString("en-US")}
            </Text>{" "}
            <Text as="span" size="xs" tone="muted">
              {/* On a stopped campaign nothing is waiting: the count is what was left. */}
              {status === "aborted" ? "never called" : "still to call"}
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

/** A contact's state, in the same dot-and-word the campaign and call statuses use. */
export function ContactStatusMark({ status }: { status: keyof typeof contactStatusPresentation }) {
  const presentation = contactStatusPresentation[status];
  return (
    <Status tone={presentation.tone} size="sm">
      {presentation.label}
    </Status>
  );
}
