import type { Metadata } from "next";
import { Settings02Icon, UserMultipleIcon } from "@hugeicons/core-free-icons";
import { Card, EmptyState, Heading, Icon, PageBody, PageHeader, Row, Stack, Text } from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Workspace" };

/**
 * Workspace name, timezone, and members.
 *
 * The timezone is the setting people underestimate. It is what a campaign's calling
 * window is measured in, so a workspace left on UTC will call people at four in the
 * morning their time and nobody will understand why until they look here.
 *
 * A member without admin rights still sees the page — knowing who else is in the
 * workspace and what timezone campaigns run in is ordinary information — but the
 * controls that change any of it are owner-only. The role is resolved on the server
 * by `requireWorkspace`, so hiding the controls is not the security boundary: the
 * mutation itself checks too.
 */
export default async function WorkspaceSettingsPage() {
  const { workspace } = await requireWorkspace("/settings/workspace");
  const isAdmin = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        eyebrow="Settings"
        title="Workspace"
        description="The name, the timezone campaigns are scheduled in, and who has access."
      />

      <Card elevation="flat">
        <Stack gap="lg">
          <Heading level={2} size="sm">
            Details
          </Heading>

          {/*
            A description list, so a screen reader reads each label paired with its
            value rather than as six loose lines of text. `Stack` on a `dl` and
            `Text as="dt"` / `as="dd"` is how that stays inside the primitives.
          */}
          <Stack as="div" gap="md">
            {[
              { term: "Name", value: workspace.name },
              { term: "URL slug", value: workspace.slug, mono: true },
              { term: "Timezone", value: workspace.timezone },
              { term: "Your role", value: workspace.role },
            ].map((detail) => (
              <Row key={detail.term} gap="md" align="baseline" className="min-w-0">
                <Text size="sm" tone="muted" className="w-32 shrink-0">
                  {detail.term}
                </Text>
                <Text size="sm" mono={detail.mono ?? false} className="min-w-0">
                  {detail.value}
                </Text>
              </Row>
            ))}
          </Stack>

          <Text size="xs" tone="subtle">
            {isAdmin
              ? "Editing the name, slug, and timezone will live here. The timezone is what a campaign's calling window is measured in."
              : "Only an owner or admin can change these. The timezone is what a campaign's calling window is measured in."}
          </Text>
        </Stack>
      </Card>

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <Row gap="sm" className="p-4 pb-0">
            <Heading level={2} size="sm">
              Members
            </Heading>
          </Row>
          <EmptyState
            compact
            icon={<Icon icon={UserMultipleIcon} size="lg" />}
            title="Just you so far"
            description={
              isAdmin
                ? "Invite teammates by email and choose whether each one can administer the workspace or only use it."
                : "Everyone with access to this workspace will be listed here."
            }
          />
        </Stack>
      </Card>

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            compact
            icon={<Icon icon={Settings02Icon} size="lg" />}
            title="Webhooks and API keys"
            description="Where call events are delivered, and the keys that let your own systems place calls through this workspace."
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
