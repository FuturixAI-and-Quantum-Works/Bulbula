import type { Metadata } from "next";
import Link from "next/link";
import { Analytics01Icon } from "@hugeicons/core-free-icons";
import {
  ButtonLink,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Text,
  TextLink,
} from "@voxai/ui";
import { SettingsTabs } from "../../../../components/SettingsTabs";
import { UsageAgents } from "../../../../components/UsageAgents";
import { UsageProviders } from "../../../../components/UsageProviders";
import { UsageRange } from "../../../../components/UsageRange";
import { UsageStats } from "../../../../components/UsageStats";
import { resolveRange } from "../../../../lib/analytics-range";
import { getUsage } from "../../../../lib/queries/usage";
import { normalizeSearchParams } from "../../../../lib/queries/calls";
import { requireWorkspace } from "../../../../lib/session";
import { formatUsageDates } from "../../../../lib/usage-format";

export const metadata: Metadata = { title: "Usage" };

/**
 * How much the workspace's agents talked, and which providers carried the calls.
 *
 * Everything here is a quantity the engine measured: minutes, calls, tokens and characters.
 * Nothing is priced. The page used to take a rate for each provider and turn usage into a
 * cost; the figures were only as good as the rates typed in, and a number that looks like a
 * bill but is not one is worse than no number, so this page stops at what was used.
 *
 * Only the preset ranges are offered, so a `from` or `to` in the address is ignored here
 * rather than shown as a window the picker cannot express.
 */
export default async function UsagePage({ searchParams }: PageProps<"/settings/usage">) {
  const { workspace } = await requireWorkspace("/settings/usage");
  const params = normalizeSearchParams(await searchParams);
  const range = resolveRange({ range: params["range"] }, new Date());
  const data = await getUsage(workspace.id, range);
  const hasUsage = data.summary.calls > 0;

  return (
    <PageBody>
      <Stack gap="md">
        <PageHeader
          eyebrow="Settings"
          title="Usage"
          description="How much your agents talked, and which providers carried the calls. Measured in minutes and calls."
          actions={
            <UsageRange
              preset={range.preset ?? "30d"}
              dates={formatUsageDates(range.fromDay, range.toDay)}
            />
          }
        />
        <SettingsTabs current="usage" />
      </Stack>

      {hasUsage ? (
        <>
          <UsageStats summary={data.summary} previous={data.previous} days={range.days} />
          <Row gap="lg" align="start" className="grid grid-cols-1 xl:grid-cols-[3fr_2fr]">
            <UsageAgents data={data} />
            <UsageProviders providers={data.providers} />
          </Row>
        </>
      ) : (
        <Card padding="none">
          <EmptyState
            icon={<Icon icon={Analytics01Icon} size="display" />}
            title="No calls in this range"
            description="Usage appears once an agent takes or places a call. Widen the range to see earlier activity."
            action={
              <>
                {range.preset === "90d" ? null : (
                  <ButtonLink as={Link} href="/settings/usage?range=90d" variant="secondary">
                    Show the last 90 days
                  </ButtonLink>
                )}
                <ButtonLink as={Link} href="/agents" variant="ghost">
                  Go to Agents
                </ButtonLink>
              </>
            }
          />
        </Card>
      )}

      <Text size="xs" tone="subtle" prose>
        Usage is measured on each call: minutes of caller audio sent for transcription, model
        tokens as the provider reports them, characters sent to the voice, and the length of the
        call on the line. Analysing a campaign call afterwards uses a little more of the model,
        which is not included. Only providers you have connected appear here. Add more on{" "}
        <TextLink as={Link} href="/connections" variant="inline">
          Connections
        </TextLink>
        .
      </Text>
    </PageBody>
  );
}
