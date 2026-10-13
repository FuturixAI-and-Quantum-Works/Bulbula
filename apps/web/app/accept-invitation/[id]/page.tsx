import type { Metadata } from "next";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { Callout, ButtonLink, Icon, Row, Stack, Text } from "@voxai/ui";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { getDb, schema } from "@voxai/db";
import { AcceptInvitation } from "../../../components/AcceptInvitation";
import { AuthCard } from "../../../components/AuthCard";
import { getSession } from "../../../lib/session";

export const metadata: Metadata = { title: "Join a workspace" };

/**
 * An invitation link, the way a teammate joins a workspace.
 *
 * Nothing emails an invitation, since this deployment configures no mail, so the link
 * the inviter copies from workspace settings is the whole delivery mechanism. That makes
 * this page the front door for everyone who joins a workspace they were invited to.
 *
 * The invitation id is a long random string and works as a capability: knowing it is
 * what lets someone see which workspace and address it is for. Accepting it is a
 * separate step that Better Auth gates on the signed-in email matching the invitation,
 * so the link alone grants nothing.
 *
 * The state is derived here, on the server, from the row and the session together:
 * missing, no longer open, open for a visitor with no account in hand, open for the
 * recipient, or open but the visitor is signed in as somebody else.
 */

type InvitationRecord = {
  workspaceName: string;
  email: string;
  role: string | null;
  status: string;
  expiresAt: Date;
};

async function findInvitation(id: string): Promise<InvitationRecord | null> {
  const rows = await getDb()
    .select({
      workspaceName: schema.organization.name,
      email: schema.invitation.email,
      role: schema.invitation.role,
      status: schema.invitation.status,
      expiresAt: schema.invitation.expiresAt,
    })
    .from(schema.invitation)
    .innerJoin(schema.organization, eq(schema.organization.id, schema.invitation.organizationId))
    .where(eq(schema.invitation.id, id))
    .limit(1);

  return rows[0] ?? null;
}

/** Why an invitation that exists can no longer be used, or `null` when it can. */
function closedReason(invitation: InvitationRecord): string | null {
  if (invitation.status === "accepted") {
    return "This invitation has already been used.";
  }
  if (invitation.status === "canceled" || invitation.status === "rejected") {
    return "This invitation was withdrawn.";
  }
  if (invitation.expiresAt.getTime() < Date.now()) {
    return "This invitation has expired.";
  }
  return null;
}

export default async function AcceptInvitationPage({
  params,
}: PageProps<"/accept-invitation/[id]">) {
  const { id } = await params;
  const invitation = await findInvitation(id);

  if (invitation === null) {
    return (
      <AuthCard
        title="Invitation not found"
        description="The link may be incomplete or out of date."
      >
        <Callout
          tone="warning"
          icon={<Icon icon={AlertCircleIcon} size="sm" />}
          title="Ask whoever invited you for a fresh link"
        />
        <ButtonLink as={Link} href="/sign-in" variant="secondary" size="lg" fullWidth>
          Go to sign in
        </ButtonLink>
      </AuthCard>
    );
  }

  const reason = closedReason(invitation);
  if (reason !== null) {
    return (
      <AuthCard
        title={`Join ${invitation.workspaceName}`}
        description="This invitation cannot be used."
      >
        <Callout tone="warning" icon={<Icon icon={AlertCircleIcon} size="sm" />} title={reason}>
          Ask an owner or admin of {invitation.workspaceName} to send a new one.
        </Callout>
        <ButtonLink as={Link} href="/sign-in" variant="secondary" size="lg" fullWidth>
          Go to sign in
        </ButtonLink>
      </AuthCard>
    );
  }

  const role = invitation.role ?? "member";
  const heading = `Join ${invitation.workspaceName}`;
  const description = `${invitation.email} was invited as ${role === "admin" ? "an admin" : "a member"}.`;
  const session = await getSession();

  if (session === null) {
    const next = encodeURIComponent(`/accept-invitation/${id}`);
    const email = encodeURIComponent(invitation.email);
    return (
      <AuthCard title={heading} description={description}>
        <Stack gap="md">
          <ButtonLink
            as={Link}
            href={`/sign-up?next=${next}&email=${email}`}
            variant="primary"
            size="lg"
            fullWidth
          >
            Create an account
          </ButtonLink>
          <ButtonLink
            as={Link}
            href={`/sign-in?next=${next}&email=${email}`}
            variant="secondary"
            size="lg"
            fullWidth
          >
            I already have an account
          </ButtonLink>
          <Row justify="center">
            <Text size="xs" tone="subtle">
              Use the address above, since the invitation only works for it.
            </Text>
          </Row>
        </Stack>
      </AuthCard>
    );
  }

  if (session.user.email.toLowerCase() !== invitation.email.toLowerCase()) {
    return (
      <AuthCard title={heading} description={description}>
        <AcceptInvitation
          mode="wrong-account"
          signedInAs={session.user.email}
          invitedEmail={invitation.email}
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard title={heading} description={description}>
      <AcceptInvitation mode="accept" invitationId={id} workspaceName={invitation.workspaceName} />
    </AuthCard>
  );
}
