import type { Metadata } from "next";
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import {
  Card,
  DescriptionList,
  Heading,
  HelpText,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import { getDb, schema } from "@voxai/db";
import { DeleteWorkspaceDialog } from "../../../../components/DeleteWorkspaceDialog";
import { SettingsTabs } from "../../../../components/SettingsTabs";
import { WorkspaceDetailsForm } from "../../../../components/WorkspaceDetailsForm";
import { WorkspaceInvites, type InvitationRow } from "../../../../components/WorkspaceInvites";
import {
  WorkspaceMembers,
  roleLabel,
  type MemberRow,
} from "../../../../components/WorkspaceMembers";
import { getAuth } from "../../../../lib/auth";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { canonicalTimezone, timezoneOptions } from "../../../../lib/timezones";

export const metadata: Metadata = { title: "Workspace" };

/**
 * Workspace name, timezone, members, and deletion.
 *
 * The timezone is the setting people underestimate. It is what a campaign's calling window
 * is measured in, so a workspace left on UTC will call people at four in the morning their
 * time and nobody will understand why until they look here.
 *
 * A member without admin rights still sees this page: knowing who else is in the workspace
 * and which zone campaigns run in is ordinary information. What they do not get is any
 * control that changes it. The role is resolved on the server, and hiding the controls is
 * not the boundary — every mutation re-checks it.
 */

export default async function WorkspaceSettingsPage() {
  const { user, workspace } = await requireWorkspace("/settings/workspace");
  const canManage = canAdminister(workspace.role);
  // A workspace saved before zones were canonicalised may carry a legacy spelling.
  const timezone = canonicalTimezone(workspace.timezone);

  const auth = getAuth();
  const requestHeaders = await headers();
  const db = getDb();

  /*
    Membership from Better Auth, the creation date from our own table.

    Membership comes from the plugin rather than a join on `member`, because it owns those
    rows and returns them with the user records already attached. Ours is independent of
    it, so all three run together rather than in sequence.
  */
  const [organization, invitations, workspaceRows] = await Promise.all([
    auth.api.getFullOrganization({
      headers: requestHeaders,
      query: { organizationId: workspace.organizationId },
    }),

    auth.api.listInvitations({
      headers: requestHeaders,
      query: { organizationId: workspace.organizationId },
    }),

    db
      .select({ createdAt: schema.workspace.createdAt })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspace.id))
      .limit(1),
  ]);

  const members: readonly MemberRow[] = (organization?.members ?? []).map((member) => ({
    id: member.id,
    userId: member.userId,
    // A member row always carries its user, but the name can be empty on an account
    // created by an OAuth provider that did not supply one. The email is the reliable
    // identifier, so it stands in rather than rendering a blank cell.
    name: member.user.name === "" ? member.user.email : member.user.name,
    email: member.user.email,
    role: member.role,
  }));

  /*
    Pending invitations only.

    `listInvitations` returns accepted, rejected, and cancelled ones too, and an accepted
    invitation beside the member it created is the same person listed twice. Expiry is left
    in: an expired-but-pending invitation is worth seeing, since the fix is to send it
    again.
  */
  const pendingInvitations: readonly InvitationRow[] = (invitations ?? [])
    .filter((invitation) => invitation.status === "pending")
    .map((invitation) => ({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role ?? null,
      expiresAt: invitation.expiresAt,
    }));

  const createdAt = workspaceRows[0]?.createdAt ?? null;

  return (
    <PageBody>
      <Stack gap="md">
        <PageHeader
          eyebrow="Settings"
          title="Workspace"
          description="The name, the timezone campaigns are scheduled in, and who has access."
        />
        <SettingsTabs current="workspace" />
      </Stack>

      {/*
        People on the left, the workspace itself on the right. On a laptop the two columns
        share the width 3 to 2; on a phone they stack with the people first, since who has
        access is what this page is most often opened for.
      */}
      <Row gap="xl" align="start" className="grid grid-cols-1 xl:grid-cols-[3fr_2fr]">
        <Stack gap="xl">
          <WorkspaceMembers
            members={members}
            workspaceName={workspace.name}
            currentUserId={user.id}
            canManage={canManage}
          />
          <WorkspaceInvites invitations={pendingInvitations} canManage={canManage} />
        </Stack>

        <Stack gap="xl">
          <Card as="section" aria-labelledby="workspace-details-heading">
            <Stack gap="lg">
              <Heading level={2} size="sm" id="workspace-details-heading">
                Details
              </Heading>

              {canManage ? (
                <WorkspaceDetailsForm
                  name={workspace.name}
                  slug={workspace.slug}
                  timezone={timezone}
                  timezones={timezoneOptions(timezone)}
                />
              ) : (
                /*
                  Read-only for a member. A `DescriptionList` rather than disabled inputs: a
                  form nobody can submit invites the attempt, and a disabled field is harder
                  to read than plain text.
                */
                <Stack gap="md">
                  <DescriptionList
                    layout="columns"
                    items={[
                      { term: "Name", value: workspace.name },
                      { term: "URL slug", value: workspace.slug },
                      { term: "Timezone", value: timezone },
                      { term: "Your role", value: roleLabel(workspace.role) },
                    ]}
                  />
                  <HelpText>
                    Only an owner or admin can change these. The timezone is what a campaign's
                    calling window is measured in.
                  </HelpText>
                </Stack>
              )}

              {createdAt === null ? null : (
                <Text size="xs" tone="subtle">
                  Created{" "}
                  {new Intl.DateTimeFormat("en-GB", {
                    timeZone: workspace.timezone,
                    dateStyle: "long",
                  }).format(createdAt)}
                </Text>
              )}
            </Stack>
          </Card>

          {/*
            The danger zone, and only for the owner. An admin can invite and remove people;
            destroying the workspace is the one action reserved to whoever owns it, and the
            server action checks for `owner` rather than `canAdminister`.
          */}
          {workspace.role === "owner" ? (
            <DeleteWorkspaceDialog workspaceName={workspace.name} />
          ) : null}
        </Stack>
      </Row>
    </PageBody>
  );
}
