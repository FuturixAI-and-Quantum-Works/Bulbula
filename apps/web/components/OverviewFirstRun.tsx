import Link from "next/link";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import {
  Aura,
  Badge,
  ButtonLink,
  Card,
  Heading,
  Icon,
  Ornament,
  Row,
  Stack,
  Status,
  Text,
} from "@voxai/ui";

/**
 * What the home page is for a workspace that has no agent and has never had a call.
 *
 * One voice moment, and the page's only aura: the glow sits behind a single message
 * rather than behind figures, because there are no figures and a grid of dashes would
 * say "broken" where this says "not started". The four-step path under it, drawn by
 * `SetupChecklist`, is the way through.
 *
 * The hero is the page's `h1`. The status line above it is the quiet counterpart of
 * the greeting a working workspace gets, and says the same thing the headline does: what
 * is on the phones and, only when nothing needs fixing, that everything is running. A
 * workspace with a failing connection and no agent yet is shown the problem below the
 * hero, so the line above must not call it all clear.
 */

export type OverviewFirstRunProps = {
  /** "Workspace name, 31 Oct, 14:05", already formatted in the workspace's zone. */
  where: string;
  /** Whether nothing is waiting in the needs-attention list. */
  isClear: boolean;
};

export function OverviewFirstRun({ where, isClear }: OverviewFirstRunProps) {
  return (
    <Stack gap="lg">
      <Row gap="sm" align="center">
        {isClear ? <Status tone="success">All clear</Status> : null}
        <Text size="sm" tone="muted">
          {where}. {isClear ? "Everything is running. " : ""}No calls in progress.
        </Text>
      </Row>

      <Card
        padding="none"
        as="section"
        aria-labelledby="overview-first-run"
        className="overflow-hidden"
      >
        <Aura className="px-6 py-16">
          <Stack gap="lg" align="center" className="text-center">
            <Stack gap="md" align="center">
              <Ornament />
              <Badge>No calls yet</Badge>
              <Heading level={1} size="xl" id="overview-first-run">
                Your first call is one test away
              </Heading>
              <Text tone="muted" className="max-w-lg">
                Talk to an agent from your browser, then read the transcript here when you hang up.
                Live calls, the day&rsquo;s numbers and recent calls fill this page after that.
              </Text>
            </Stack>
            <Row gap="md" justify="center">
              <ButtonLink
                as={Link}
                href="/agents/new"
                variant="voice"
                size="lg"
                startIcon={<Icon icon={PlusSignIcon} />}
              >
                Create agent
              </ButtonLink>
              <ButtonLink as={Link} href="/connections" variant="secondary" size="lg">
                Connect providers
              </ButtonLink>
            </Row>
          </Stack>
        </Aura>
      </Card>
    </Stack>
  );
}
