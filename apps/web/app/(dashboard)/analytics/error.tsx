"use client";

import Link from "next/link";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Button, ButtonLink, Card, EmptyState, Icon, PageBody, PageHeader } from "@voxai/ui";

/**
 * What the analytics page shows when its queries fail.
 *
 * Its own boundary rather than the dashboard's, so the title stays and the failure is
 * described in this page's terms: a bad range falls back by itself, so what reaches here
 * is a database error, and "Try again" re-runs the queries.
 */
export default function AnalyticsError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const reference =
    error.digest === undefined
      ? ""
      : ` The server log has the details under reference ${error.digest}.`;

  return (
    <PageBody>
      <PageHeader title="Analytics" />
      <Card padding="none">
        <EmptyState
          compact
          variant="error"
          icon={<Icon icon={AlertCircleIcon} size="display" />}
          title="Analytics could not load"
          description={`The figures could not be read, so nothing is shown rather than something wrong.${reference}`}
          action={
            <>
              <Button variant="primary" onClick={retry}>
                Try again
              </Button>
              <ButtonLink as={Link} href="/calls" variant="ghost">
                View calls instead
              </ButtonLink>
            </>
          }
        />
      </Card>
    </PageBody>
  );
}
