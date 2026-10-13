"use client";

import Link from "next/link";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Button, ButtonLink, Card, EmptyState, Icon, PageBody } from "@voxai/ui";

/**
 * What a campaign page shows when it throws.
 *
 * Specific to campaigns so the way out is the campaign list rather than the overview,
 * and so a failed read says what could not be read. The sidebar stays, as with the
 * dashboard's own boundary.
 */
export default function CampaignsError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const reference =
    error.digest === undefined
      ? ""
      : ` If it keeps failing, the server log has the details under reference ${error.digest}.`;

  return (
    <PageBody>
      <Card padding="none">
        <EmptyState
          variant="error"
          icon={<Icon icon={AlertCircleIcon} size="display" />}
          title="Campaigns couldn't load"
          description={`Something went wrong reading this campaign page. Nothing was changed. Try again, or go back to the list.${reference}`}
          action={
            <>
              <Button variant="primary" onClick={retry}>
                Try again
              </Button>
              <ButtonLink as={Link} href="/campaigns">
                All campaigns
              </ButtonLink>
            </>
          }
        />
      </Card>
    </PageBody>
  );
}
