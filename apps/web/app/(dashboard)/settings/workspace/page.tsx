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
  Stack,
  Text,
} from "@voxai/ui";
import { getDb, schema } from "@voxai/db";
import { DeleteWorkspaceDialog } from "../../../../components/DeleteWorkspaceDialog";
import { WorkspaceDetailsForm } from "../../../../components/WorkspaceDetailsForm";
import {
  WorkspaceMembers,
  type InvitationRow,
  type MemberRow,
} from "../../../../components/WorkspaceMembers";
import { getAuth } from "../../../../lib/auth";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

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

/**
 * The zones offered in the picker.
 *
 * `UTC` is prepended because `Intl.supportedValuesOf("timeZone")` returns only the IANA
 * *region* zones and omits `UTC` itself — verified against Node, which reports 418 zones
 * with `UTC` absent. Since `UTC` is the column's own default and a perfectly reasonable
 * answer for a distributed team, a picker built from that list alone would fail to offer
 * the single most likely value, and a validator built on membership alone would reject it.
 * The server action validates with `isValidTimezone`, which accepts both.
 */
function timezoneOptions(current: string): readonly string[] {
  const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];
  // A workspace saved with an alias this runtime does not list would otherwise have its
  // own zone missing from the picker, and the select would silently show the first option
  // as if that were the stored value.
  return zones.includes(current) ? zones : [current, ...zones];
}

export default async function WorkspaceSettingsPage() {
  const { user, workspace } = await requireWorkspace("/settings/workspace");
  const canManage = canAdminister(workspace.role);

  const auth = getAuth();
  const requestHeaders = await headers();
  const db = getDb();

  /*
    Membership from Better Auth, the floor and billing history from our own tables.

    Membership comes from the plugin rather than a join on `member`, because it owns those
    rows and returns them with the user records already attached. The two of ours are
    independent of it, so all three run together rather than in sequence.
  */
  const [organization, invitations, workspaceRows, ledgerRows] = await Promise.all([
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

    /*
      Whether any billing history exists, which decides whether deletion is possible at
      all: `ledger_entry` references the workspace with `onDelete: "restrict"`. One row is
      enough to know, so this is a `limit(1)` rather than a count.
    */
    db
      .select({ id: schema.ledgerEntry.id })
      .from(schema.ledgerEntry)
      .where(eq(schema.ledgerEntry.workspaceId, workspace.id))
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
  const hasBillingHistory = ledgerRows.length > 0;

  return (
    <PageBody>
      <PageHeader
        eyebrow="Settings"
        title="Workspace"
        description="The name, the timezone campaigns are scheduled in, and who has access."
      />

      <Stack gap="md" as="section" aria-labelledby="workspace-details-heading">
        <Heading level={2} size="sm" id="workspace-details-heading">
          Details
        </Heading>

        <Card elevation="flat">
          {canManage ? (
            <WorkspaceDetailsForm
              name={workspace.name}
              slug={workspace.slug}
              timezone={workspace.timezone}
              timezones={timezoneOptions(workspace.timezone)}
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
                  { term: "Timezone", value: workspace.timezone },
                  { term: "Your role", value: workspace.role },
                ]}
              />
              <HelpText>
                Only an owner or admin can change these. The timezone is what a campaign's
                calling window is measured in.
              </HelpText>
            </Stack>
          )}
        </Card>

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

      <WorkspaceMembers
        members={members}
        invitations={pendingInvitations}
        currentUserId={user.id}
        canManage={canManage}
      />

      {/*
        The danger zone, and only for the owner. An admin can invite and remove people;
        destroying the workspace is the one action reserved to whoever owns it, and the
        server action checks for `owner` rather than `canAdminister`.
      */}
      {workspace.role === "owner" ? (
        <Stack gap="md" as="section" aria-labelledby="workspace-danger-heading">
          <Heading level={2} size="sm" id="workspace-danger-heading">
            Danger zone
          </Heading>
          <DeleteWorkspaceDialog
            workspaceName={workspace.name}
            hasBillingHistory={hasBillingHistory}
          />
        </Stack>
      ) : null}
    </PageBody>
  );
}
