"use client";

import Link from "next/link";
import { AlertCircleIcon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Button, ButtonLink, Card, EmptyState, Icon, PageBody } from "@voxai/ui";

/**
 * What a dashboard page shows when it throws.
 *
 * Lives inside the `(dashboard)` group so it replaces only the page, not the layout:
 * the sidebar and workspace switcher stay, and the user can move to any other screen
 * instead of facing Next's bare fallback with no way out but reload.
 *
 * The digest is the only detail shown. In production Next strips a server error's
 * message before it reaches the browser, and the digest is what the server log
 * prints beside the real stack, so it is what the person running this instance
 * needs to find it.
 */
export default function DashboardError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  /** Refetches the page's server data, then re-renders. `reset` alone would only
   *  re-render the client tree and hit the same failed payload. */
  retry: () => void;
}) {
  const reference =
    error.digest === undefined
      ? ""
      : ` If it keeps failing, the server log has the details under reference ${error.digest}.`;

  return (
    <PageBody>
      <Card padding="none" elevation="flat">
        <EmptyState
          icon={<Icon icon={AlertCircleIcon} size="display" />}
          title="This page couldn't load"
          description={`Something went wrong while loading it. Try again, or go somewhere else in the meantime.${reference}`}
          action={
            <>
              <Button variant="primary" onClick={retry}>
                Try again
              </Button>
              <ButtonLink as={Link} href="/overview" endIcon={<Icon icon={ArrowRight01Icon} />}>
                Go to overview
              </ButtonLink>
            </>
          }
        />
      </Card>
    </PageBody>
  );
}
