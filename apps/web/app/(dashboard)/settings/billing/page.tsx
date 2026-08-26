import type { Metadata } from "next";
import { Wallet01Icon } from "@hugeicons/core-free-icons";
import { Card, EmptyState, Heading, Icon, PageBody, PageHeader, Row, Stack, Text } from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { formatMicroDollars } from "@voxai/core";

export const metadata: Metadata = { title: "Billing" };

/**
 * Balance and usage.
 *
 * The balance is real rather than a placeholder — `requireWorkspace` already loaded
 * it, and it is the one number on this page that exists today. It is stored in
 * micro-dollars so a fraction of a cent stays exact across thousands of per-call
 * charges, and `formatMicroDollars` from `@voxai/core` is what turns that into
 * something readable. Dividing by a million here instead would put a second,
 * drifting copy of that conversion in the app.
 *
 * Note that a non-owner still sees this page. Knowing whether the workspace is about
 * to run out of credit matters to anyone placing calls; it is changing the payment
 * method that is owner-only, so the restriction belongs on the action rather than on
 * the route.
 */
export default async function BillingSettingsPage() {
  const { workspace } = await requireWorkspace("/settings/billing");
  const isAdmin = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        eyebrow="Settings"
        title="Billing"
        description="What is left on the balance, what has been spent, and where the money went."
      />

      <Card elevation="flat">
        <Stack gap="sm">
          <Text size="sm" tone="muted">
            Current balance
          </Text>
          {/*
            `tabular` so the figure does not shift width as the digits change —
            this is a number that ticks down while calls are running.
          */}
          <Row gap="sm" align="baseline">
            <Heading level={2} size="xl" className="tabular-nums">
              {formatMicroDollars(workspace.balanceMicros)}
            </Heading>
          </Row>
          <Text size="xs" tone="subtle">
            {isAdmin
              ? "Calls stop being placed once the balance reaches the floor set for this workspace."
              : "Only an owner or admin can add credit. Calls stop once the balance reaches this workspace's floor."}
          </Text>
        </Stack>
      </Card>

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={Wallet01Icon} size="display" />}
            title="No usage yet"
            description="Once calls have run, this breaks spend down by transcription, model, speech, and carrier, alongside invoices and the payment method on file."
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
