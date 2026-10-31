"use client";

import Link from "next/link";
import {
  Alert02Icon,
  ArrowRight01Icon,
  Call02Icon,
  PlugSocketIcon,
  RefreshIcon,
  Robot01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons";
import {
  Button,
  ButtonLink,
  Card,
  CopyField,
  DescriptionList,
  Divider,
  Heading,
  Icon,
  IconDisc,
  LinkTile,
  PageBody,
  Row,
  Stack,
  Text,
} from "@voxai/ui";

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
 * needs to find it. The page says so rather than leaving the reader to wonder why
 * there is no message.
 */

const SHORTCUTS = [
  { href: "/agents", title: "Agents", icon: Robot01Icon },
  { href: "/calls", title: "Calls", icon: Call02Icon },
  { href: "/numbers", title: "Numbers", icon: SmartPhone01Icon },
  { href: "/connections", title: "Connections", icon: PlugSocketIcon },
] as const;

export default function DashboardError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  /** Refetches the page's server data, then re-renders. `reset` alone would only
   *  re-render the client tree and hit the same failed payload. */
  retry: () => void;
}) {
  // Only a server error carries a digest. Without one the page failed while drawing
  // itself in the browser, where the message is not hidden and the server log has nothing.
  const isServerError = error.digest !== undefined;
  return (
    <PageBody>
      <Card
        as="section"
        padding="xl"
        role="alert"
        aria-labelledby="dashboard-error-title"
        className="mx-auto mt-10 w-full max-w-180"
      >
        <Stack gap="xl">
          <Row gap="lg" align="start">
            <IconDisc tone="danger" icon={<Icon icon={Alert02Icon} size="lg" />} />
            <Stack gap="xs" className="min-w-0 flex-1 basis-80">
              <Text eyebrow size="xs" tone="danger">
                Page error
              </Text>
              <Heading level={1} size="xl" id="dashboard-error-title">
                This page couldn&rsquo;t load
              </Heading>
              <Text tone="muted">
                Something went wrong while loading it. The sidebar still works, so you can go
                somewhere else while you sort this out.
              </Text>
            </Stack>
          </Row>

          <Divider />

          <DescriptionList
            layout="rows"
            items={[
              {
                term: "What happened",
                value: isServerError
                  ? "The server hit an error while building this page. A server error hides its message from the browser, so the detail is in the server log only."
                  : "The page hit an error while drawing itself in your browser. The detail is in the browser console.",
              },
              {
                term: "What to try",
                value: (
                  <Stack as="ol" gap="xs" className="m-0 list-decimal ps-5">
                    <Text as="li" size="sm">
                      Try again. A one-off failure, such as a database restart, clears itself.
                    </Text>
                    <Text as="li" size="sm">
                      {isServerError
                        ? "If it fails again, search the server log for the reference below."
                        : "If it fails again, reload the page and check the browser console."}
                    </Text>
                    <Text as="li" size="sm">
                      Check that the database and the worker are running.
                    </Text>
                  </Stack>
                ),
              },
            ]}
          />

          {error.digest === undefined ? null : (
            <CopyField label="Reference" value={error.digest} />
          )}

          <Row gap="md">
            <Button
              variant="primary"
              size="lg"
              onClick={retry}
              startIcon={<Icon icon={RefreshIcon} />}
            >
              Try again
            </Button>
            <ButtonLink
              as={Link}
              href="/overview"
              variant="secondary"
              size="lg"
              endIcon={<Icon icon={ArrowRight01Icon} />}
            >
              Go to Home
            </ButtonLink>
          </Row>

          <Divider />

          <Stack gap="md">
            <Text eyebrow size="xs" tone="subtle">
              Or go straight to
            </Text>
            <Row
              gap="md"
              align="stretch"
              className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]"
            >
              {SHORTCUTS.map((shortcut) => (
                <LinkTile
                  key={shortcut.href}
                  as={Link}
                  href={shortcut.href}
                  title={shortcut.title}
                  icon={<Icon icon={shortcut.icon} />}
                />
              ))}
            </Row>
          </Stack>
        </Stack>
      </Card>
    </PageBody>
  );
}
