import type { Metadata } from "next";
import Link from "next/link";
import { Call02Icon, PlusSignIcon, Robot01Icon } from "@hugeicons/core-free-icons";
import {
  ButtonLink,
  Card,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Skeleton,
  Stack,
  Text,
} from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Overview" };

/**
 * The dashboard's home.
 *
 * Structure only at this point: each panel is a placeholder for the surface that
 * will fill it, and none of them invents a number. That is deliberate rather than
 * lazy — a fake "142 calls today" is indistinguishable from a real figure at a
 * glance, and someone will screenshot it.
 *
 * The shape of the page is the decision worth making now. Someone who opens this
 * every morning wants two things answered before they read anything: is something
 * happening on the phones right now, and did anything break overnight. So live
 * activity is first and full width, the 24-hour summary is second, and the lists
 * you drill into are last.
 */

/**
 * The 24-hour summary tiles.
 *
 * A list rather than four copies of the same markup, and each entry says what the
 * figure actually measures. "Calls placed" alone invites the question of whether a
 * retry counts, and the answer belongs on the tile rather than in a tooltip.
 */
const SUMMARY_METRICS = [
  { label: "Calls placed", detail: "Outbound, including retries" },
  { label: "Calls received", detail: "Inbound to your numbers" },
  { label: "Average duration", detail: "Connected calls only" },
  { label: "Spend", detail: "Telephony and model usage" },
] as const;

export default async function OverviewPage() {
  const { workspace } = await requireWorkspace("/overview");

  return (
    <PageBody>
      <PageHeader
        title="Overview"
        description={`What is happening across ${workspace.name} right now.`}
        actions={
          <ButtonLink
            as={Link}
            href="/agents"
            variant="primary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            New agent
          </ButtonLink>
        }
      />

      {/*
        Live calls, first and full width. The only panel here whose content changes
        second to second, and the reason someone leaves this tab open all day.
      */}
      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <Row gap="sm" justify="between" className="p-4 pb-0">
            <Heading level={2} size="sm">
              Live calls
            </Heading>
          </Row>
          <EmptyState
            icon={<Icon icon={Call02Icon} size="display" />}
            title="No calls in progress"
            description="Calls appear here as they connect, each with the agent's state and a transcript that fills in as the conversation happens."
            action={
              <ButtonLink as={Link} href="/calls" variant="secondary">
                View call history
              </ButtonLink>
            }
          />
        </Stack>
      </Card>

      <Stack gap="md">
        <Heading level={2} size="sm">
          Last 24 hours
        </Heading>
        {/*
          A grid rather than a wrapping row, so the four tiles stay equal width and
          break 4 → 2 → 1 at the same points every time. `Row`'s own flex layout
          would leave a lone tile on the last line stretched to full width.
        */}
        <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {SUMMARY_METRICS.map((metric) => (
            <Card key={metric.label} elevation="flat" className="min-w-0">
              <Stack gap="sm">
                <Text size="sm" tone="muted">
                  {metric.label}
                </Text>
                {/*
                  A skeleton rather than a zero. "0 calls" is a claim about the
                  workspace; a placeholder is a claim about the page, and only the
                  second one is true yet. Sized to the figure it will hold so
                  nothing jumps when the real number lands.
                */}
                <Skeleton height="2rem" width="4rem" />
                <Text size="xs" tone="subtle">
                  {metric.detail}
                </Text>
              </Stack>
            </Card>
          ))}
        </Row>
      </Stack>

      <Row gap="lg" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
        <Card elevation="flat" className="min-w-0">
          <Stack gap="md">
            <Heading level={2} size="sm">
              Recent calls
            </Heading>
            <EmptyState
              compact
              icon={<Icon icon={Call02Icon} size="lg" />}
              title="No calls yet"
              description="The most recent calls will be listed here, each linking to its transcript, recording, and cost."
            />
          </Stack>
        </Card>

        <Card elevation="flat" className="min-w-0">
          <Stack gap="md">
            <Heading level={2} size="sm">
              Agents
            </Heading>
            <EmptyState
              compact
              icon={<Icon icon={Robot01Icon} size="lg" />}
              title="No agents yet"
              description="An agent holds the prompt, the voice, and the number it answers on."
              action={
                <ButtonLink as={Link} href="/agents" variant="primary">
                  Create an agent
                </ButtonLink>
              }
            />
          </Stack>
        </Card>
      </Row>
    </PageBody>
  );
}
