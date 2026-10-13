"use client";

import { useState } from "react";
import { UserMultipleIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Form,
  Heading,
  HelpText,
  Icon,
  Input,
  Row,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  toast,
} from "@voxai/ui";
import {
  cancelInvitation,
  inviteMember,
  removeMember,
  updateMemberRole,
} from "../app/(dashboard)/settings/workspace/actions";

/**
 * Who has access to the workspace, and the controls that change it.
 *
 * Membership belongs to Better Auth, so every mutation here goes through a server action
 * that calls its API. This component holds no membership state of its own beyond what is
 * in flight: after each action the server revalidates and the page re-renders with the
 * new list, rather than this component maintaining a second copy that could disagree.
 *
 * ## Invitations do not send email
 *
 * This deployment configures no `sendInvitationEmail`, so inviting someone creates a
 * pending invitation and delivers nothing. The invite link is shown for the inviter to
 * pass on. Saying "invitation sent" would be false in a way that only surfaces a week
 * later, so the copy says what actually happened.
 */

export type MemberRow = {
  /** Better Auth's member id, which is what the mutations address. */
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
};

export type InvitationRow = {
  id: string;
  email: string;
  role: string | null;
  expiresAt: Date;
};

export type WorkspaceMembersProps = {
  members: readonly MemberRow[];
  invitations: readonly InvitationRow[];
  /** The signed-in user, so their own row can be marked and its remove button withheld. */
  currentUserId: string;
  /** Whether the signed-in user may invite and remove people. */
  canManage: boolean;
};

/** The roles this UI assigns. Owner is deliberately absent: see the server action. */
const ASSIGNABLE_ROLES = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
] as const;

/**
 * A role's badge tone.
 *
 * Owner is accent because it is singular and consequential; admin is neutral-but-marked;
 * a plain member gets no emphasis. The label carries the meaning either way, so the tone
 * is reinforcement rather than the signal.
 */
function roleTone(role: string) {
  if (role === "owner") return "accent" as const;
  if (role === "admin") return "info" as const;
  return "neutral" as const;
}

export function WorkspaceMembers({
  members,
  invitations,
  currentUserId,
  canManage,
}: WorkspaceMembersProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("member");
  const [isInviting, setIsInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  /** Which row has an action in flight, so only that row's button shows a spinner. */
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleInvite(): Promise<void> {
    setIsInviting(true);
    setInviteError(null);

    const result = await inviteMember({ email, role });
    setIsInviting(false);

    if (result.status === "error") {
      setInviteError(result.message);
      return;
    }

    setEmail("");
    /*
      "Recorded", not "sent", and no link.

      Nothing emails the invitation, and there is no `/accept-invitation` route to link
      to yet either — so a URL shown here would be a 404 the inviter would forward to a
      colleague. The invitation row is real and will work the moment either half exists,
      which is exactly what this says and no more.
    */
    toast.success(`${result.email} invited`, {
      description: "They appear under pending invitations until they join.",
    });
  }

  async function handleRoleChange(memberId: string, nextRole: string): Promise<void> {
    setBusyId(memberId);
    const result = await updateMemberRole({ memberId, role: nextRole });
    setBusyId(null);

    if (result.status === "error") {
      toast.error("Could not change that role", { description: result.message });
      return;
    }
    toast.success("Role updated");
  }

  async function handleRemove(memberId: string, memberName: string): Promise<void> {
    setBusyId(memberId);
    const result = await removeMember({ memberId });
    setBusyId(null);

    if (result.status === "error") {
      toast.error("Could not remove that member", { description: result.message });
      return;
    }
    toast.success(`${memberName} no longer has access`);
  }

  async function handleCancelInvitation(invitationId: string, invitedEmail: string): Promise<void> {
    setBusyId(invitationId);
    const result = await cancelInvitation({ invitationId });
    setBusyId(null);

    if (result.status === "error") {
      toast.error("Could not cancel that invitation", { description: result.message });
      return;
    }
    toast.success(`Invitation for ${invitedEmail} cancelled`);
  }

  return (
    <Stack gap="xl">
      <Stack gap="md" as="section" aria-labelledby="workspace-members-heading">
        <Heading level={2} size="sm" id="workspace-members-heading">
          Members
        </Heading>

        <Card padding="none" elevation="flat">
          <Table caption="People with access to this workspace">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Email</TableHeaderCell>
                <TableHeaderCell>Role</TableHeaderCell>
                {/*
                  The header is announced but not drawn. A visible "Actions" label over a
                  column of ghost buttons is noise for a sighted reader, while a column
                  with no accessible name at all leaves a screen reader user counting
                  columns to work out what the last one holds.
                */}
                <TableHeaderCell align="end" labelHidden>
                  Actions
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {members.map((member) => {
                const isSelf = member.userId === currentUserId;
                const isOwner = member.role === "owner";
                const isBusy = busyId === member.id;

                return (
                  <TableRow key={member.id}>
                    <TableCell>
                      <Row gap="sm" align="center">
                        <Text size="sm">{member.name}</Text>
                        {isSelf ? (
                          <Badge tone="neutral" size="sm">
                            You
                          </Badge>
                        ) : null}
                      </Row>
                    </TableCell>
                    <TableCell>{member.email}</TableCell>
                    <TableCell>
                      {/*
                        An owner's role is shown rather than edited, and a member's is a
                        live select: the change takes effect immediately, with no save
                        step, which is what a select with no submit button implies.
                      */}
                      {canManage && !isOwner ? (
                        <Select
                          size="sm"
                          value={member.role}
                          disabled={isBusy}
                          aria-label={`Role for ${member.name}`}
                          onChange={(event) =>
                            void handleRoleChange(member.id, event.target.value)
                          }
                        >
                          {ASSIGNABLE_ROLES.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Badge tone={roleTone(member.role)} size="sm">
                          {member.role}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell align="end">
                      {/*
                        No remove button for an owner or for yourself. The server refuses
                        both, and offering a control that always fails is worse than not
                        offering it: the reason it fails is not visible until it does.
                      */}
                      {canManage && !isOwner && !isSelf ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={isBusy}
                          onClick={() => void handleRemove(member.id, member.name)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      </Stack>

      {invitations.length > 0 ? (
        <Stack gap="md" as="section" aria-labelledby="workspace-invitations-heading">
          <Stack gap="xs">
            <Heading level={2} size="sm" id="workspace-invitations-heading">
              Pending invitations
            </Heading>
            <Text size="xs" tone="muted">
              These people have been invited but have not joined yet.
            </Text>
          </Stack>

          <Card padding="none" elevation="flat">
            <Table caption="Pending invitations">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Email</TableHeaderCell>
                  <TableHeaderCell>Role</TableHeaderCell>
                  <TableHeaderCell>Expires</TableHeaderCell>
                  <TableHeaderCell align="end" labelHidden>
                    Actions
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invitations.map((invitation) => (
                  <TableRow key={invitation.id}>
                    <TableCell>{invitation.email}</TableCell>
                    <TableCell>
                      <Badge tone={roleTone(invitation.role ?? "member")} size="sm">
                        {invitation.role ?? "member"}
                      </Badge>
                    </TableCell>
                    <TableCell nowrap>
                      {/*
                        Formatted on the client, so the reader sees their own local time
                        rather than the server's. An expiry an hour off reads as the page
                        being wrong.
                      */}
                      {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
                        invitation.expiresAt,
                      )}
                    </TableCell>
                    <TableCell align="end">
                      {canManage ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={busyId === invitation.id}
                          onClick={() =>
                            void handleCancelInvitation(invitation.id, invitation.email)
                          }
                        >
                          Cancel
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </Stack>
      ) : null}

      {canManage ? (
        <Stack gap="md" as="section" aria-labelledby="workspace-invite-heading">
          <Stack gap="xs">
            <Heading level={2} size="sm" id="workspace-invite-heading">
              Invite someone
            </Heading>
            {/*
              Stated plainly, because the gap is real: the invitation is recorded and
              nothing delivers it. A user who assumes an email went out waits a week
              before asking why nobody joined.
            */}
            <Text size="xs" tone="muted">
              VoxAI records the invitation but does not email it yet. Tell the person
              directly, and they will be able to join once they sign up with this address.
            </Text>
          </Stack>

          <Card elevation="flat">
            <Form onSubmit={() => void handleInvite()}>
              <Stack gap="lg">
                {/*
                  `stackOnMobile` so the two controls and the button sit in a row on a
                  laptop and stack at 390px, where three side by side would leave the
                  email field about forty pixels wide.
                */}
                <Row gap="md" align="end" stackOnMobile>
                  <Field
                    label="Email address"
                    required
                    className="grow"
                    {...(inviteError !== null ? { error: inviteError } : {})}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        type="email"
                        value={email}
                        placeholder="teammate@example.com"
                        autoComplete="off"
                        onChange={(event) => setEmail(event.target.value)}
                      />
                    )}
                  </Field>

                  <Field label="Role" hint="An admin can invite and remove people.">
                    {(control) => (
                      <Select
                        {...control}
                        value={role}
                        onChange={(event) => setRole(event.target.value)}
                      >
                        {ASSIGNABLE_ROLES.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>

                  <Button
                    type="submit"
                    variant="primary"
                    loading={isInviting}
                    disabled={email.trim() === ""}
                    className="shrink-0"
                  >
                    Invite
                  </Button>
                </Row>

              </Stack>
            </Form>
          </Card>
        </Stack>
      ) : (
        <HelpText>Only an owner or admin can invite or remove people.</HelpText>
      )}

      {members.length === 0 ? (
        <EmptyState
          compact
          icon={<Icon icon={UserMultipleIcon} size="lg" />}
          title="Nobody here yet"
          description="Everyone with access to this workspace will be listed here."
        />
      ) : null}
    </Stack>
  );
}
