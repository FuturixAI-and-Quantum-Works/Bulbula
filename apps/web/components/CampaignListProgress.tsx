import { ProgressBar, Stack, Text } from "@voxai/ui";
import type { CampaignProgress, CampaignStatus } from "@voxai/core";
import { calledCount, progressParts } from "../lib/campaign-progress";
import { formatCount, formatPercent } from "../lib/format";

/**
 * The progress cell of a campaign row: a bar, and under it the count in words.
 *
 * The bar carries the shape and the sentence carries the numbers, so nothing here is
 * colour alone. A campaign that has called nobody gets a sentence instead of an empty
 * bar, because a zero-width bar looks the same for a campaign that has not started and
 * one that has no list, and only one of those needs an upload.
 */

export type CampaignListProgressProps = {
  campaignName: string;
  progress: CampaignProgress;
  status: CampaignStatus;
};

function Figure({ children }: { children: string }) {
  return (
    <Text as="span" size="xs" weight="medium" mono tabular>
      {children}
    </Text>
  );
}

export function CampaignListProgress({
  campaignName,
  progress,
  status,
}: CampaignListProgressProps) {
  if (progress.total === 0) {
    return (
      <Text size="sm" tone="subtle">
        {status === "draft"
          ? "No contacts uploaded yet, so there is nothing to dial."
          : "No contacts on this campaign."}
      </Text>
    );
  }

  const called = calledCount(progress);
  const finished = progress.done + progress.failed;

  return (
    <Stack gap="xs">
      <ProgressBar
        segments={progressParts(progress, status)}
        total={progress.total}
        label={`${campaignName} progress`}
        size="md"
      />
      <Text size="xs" tone="muted">
        {called === 0 && (status === "draft" || status === "scheduled") ? (
          <>
            Not started · <Figure>{formatCount(progress.total)}</Figure> contacts
          </>
        ) : (
          <>
            <Figure>{formatCount(called)}</Figure> of <Figure>{formatCount(progress.total)}</Figure>{" "}
            called
            {finished === 0 ? null : (
              <>
                {" · "}
                <Figure>{formatPercent(progress.done / finished)}</Figure> answered
              </>
            )}
            {status === "aborted" && progress.pending > 0 ? (
              <>
                {" · "}
                <Figure>{formatCount(progress.pending)}</Figure> never called
              </>
            ) : null}
          </>
        )}
      </Text>
    </Stack>
  );
}
