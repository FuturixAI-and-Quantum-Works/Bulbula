"use client";

import { useState } from "react";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Dialog,
  Heading,
  Icon,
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
import { removeMember, updateMemberRole } from "../app/(dashboard)/settings/workspace/actions";

/**
 * Who has access to the workspace, and the controls that change it.
 *
 * Membership belongs to Better Auth, so every mutation goes through a server action that
 * calls its API. This component holds no membership state beyond what is in flight: after
 * each action the server revalidates and the page re-renders with the new list, rather
 * than this component keeping a second copy that could disagree.
 *
 * ## Both changes ask first
 *
 * Changing a role and removing a person both change what someone can reach, and a select
 * that applies on change is one stray scroll away from promoting the wrong row. So the
 * select only proposes: it stays on the stored role, a dialog states the consequence, and
 * the change happens on confirm. Removal asks the same way.
 *
 * Inviting people is `WorkspaceInvites`.
 */

export type MemberRow = {
  /** Better Auth's member id, which is what the mutations address. */
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
};

export type WorkspaceMembersProps = {
  members: readonly MemberRow[];
  workspaceName: string;
  /** The signed-in user, so their own row can be marked and its remove button withheld. */
  currentUserId: string;
  /** Whether the signed-in user may change roles and remove people. */
  canManage: boolean;
};

/** The roles this UI assigns. Owner is deliberately absent: see the server action. */
const ASSIGNABLE_ROLES = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
] as const;

/** What each role can do, said where the choice is confirmed. */
const ROLE_CONSEQUENCE = {
  admin: "Admins can change workspace settings, invite people, and remove members.",
  member:
    "Members can work with agents, calls and numbers, but cannot change settings or manage people.",
} as const;

/**
 * A role's badge tone. Owner is accent because it is singular and consequential; admin is
 * marked; a plain member gets no emphasis. The label carries the meaning either way.
 */
export function roleTone(role: string) {
  if (role === "owner") return "accent" as const;
  if (role === "admin") return "info" as const;
  return "neutral" as const;
}

/** A role as the person reads it: "Owner", "Admin", "Member". */
export function roleLabel(role: string): string {
  return role === "" ? role : `${role.charAt(0).toLocaleUpperCase()}${role.slice(1)}`;
}

/** The change waiting on a confirmation, or nothing. */
type PendingChange =
  | { kind: "role"; member: MemberRow; role: "admin" | "member" }
  | { kind: "remove"; member: MemberRow };

/** The dialog's words for a change: what it is, what follows from it, and the button. */
function confirmCopy(change: PendingChange | null, workspaceName: string) {
  if (change === null) {
    return { title: "", description: "", action: "" };
  }
  if (change.kind === "remove") {
    return {
      title: `Remove ${change.member.name}?`,
      description: `They lose access to ${workspaceName} immediately. Their account is not deleted, and they can be invited again.`,
      action: "Remove from workspace",
    };
  }
  return {
    title: `Make ${change.member.name} ${change.role === "admin" ? "an admin" : "a member"}?`,
    description: ROLE_CONSEQUENCE[change.role],
    action: change.role === "admin" ? "Make admin" : "Make member",
  };
}

function isAssignableRole(role: string): role is "admin" | "member" {
  return role === "admin" || role === "member";
}

export function WorkspaceMembers({
  members,
  workspaceName,
  currentUserId,
  canManage,
}: WorkspaceMembersProps) {
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  function propose(change: PendingChange): void {
    setDialogError(null);
    setPending(change);
  }

  async function handleConfirm(change: PendingChange): Promise<void> {
    setIsWorking(true);
    setDialogError(null);

    const result =
      change.kind === "role"
        ? await updateMemberRole({ memberId: change.member.id, role: change.role })
        : await removeMember({ memberId: change.member.id });
    setIsWorking(false);

    if (result.status === "error") {
      setDialogError(result.message);
      return;
    }

    setPending(null);
    toast.success(
      change.kind === "role"
        ? `${change.member.name} is now ${change.role === "admin" ? "an admin" : "a member"}`
        : `${change.member.name} no longer has access`,
    );
  }

  const copy = confirmCopy(pending, workspaceName);

  return (
    <Stack gap="md" as="section" aria-labelledby="workspace-members-heading">
      <Stack gap="xs">
        <Row gap="sm" align="baseline">
          <Heading level={2} size="sm" id="workspace-members-heading">
            Members
          </Heading>
          <Text as="span" size="sm" tone="subtle">
            {members.length === 1 ? "1 person" : `${members.length} people`}
          </Text>
        </Row>
        <Text size="sm" tone="muted" prose>
          Admins can change workspace settings, invite people and remove members. Members can work
          with agents, calls and numbers, but cannot change settings or manage people. Changing a
          role asks you to confirm first.
        </Text>
      </Stack>

      <Table caption="People with access to this workspace">
        <TableHead>
          <TableRow>
            <TableHeaderCell>Member</TableHeaderCell>
            <TableHeaderCell>Role</TableHeaderCell>
            {/*
              Announced but not drawn. A visible "Actions" label over a column of ghost
              buttons is noise for a sighted reader, while a column with no accessible
              name leaves a screen reader user counting columns.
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

            return (
              <TableRow key={member.id}>
                <TableCell>
                  <Row gap="md" align="center" wrap={false}>
                    <Avatar name={member.name} decorative size="md" />
                    <Stack gap="none" className="min-w-0">
                      <Row gap="sm" align="center">
                        <Text size="sm" weight="medium">
                          {member.name}
                        </Text>
                        {isSelf ? (
                          <Badge tone="neutral" size="sm">
                            You
                          </Badge>
                        ) : null}
                      </Row>
                      {/* Only when the name is not itself the address. */}
                      {member.name === member.email ? null : (
                        <Text size="xs" tone="subtle">
                          {member.email}
                        </Text>
                      )}
                    </Stack>
                  </Row>
                </TableCell>
                <TableCell>
                  {canManage && !isOwner ? (
                    <Select
                      size="sm"
                      value={member.role}
                      wrapperClassName="w-32"
                      aria-label={`Role for ${member.name}`}
                      onChange={(event) => {
                        const nextRole = event.target.value;
                        if (isAssignableRole(nextRole) && nextRole !== member.role) {
                          propose({ kind: "role", member, role: nextRole });
                        }
                      }}
                    >
                      {ASSIGNABLE_ROLES.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Badge tone={roleTone(member.role)} size="sm">
                      {roleLabel(member.role)}
                    </Badge>
                  )}
                </TableCell>
                <TableCell align="end">
                  {/*
                      No remove button for an owner or for yourself. The server refuses
                      both, and offering a control that always fails is worse than not
                      offering it: the reason is not visible until it does.
                    */}
                  {canManage && !isOwner && !isSelf ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => propose({ kind: "remove", member })}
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

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !isWorking) setPending(null);
        }}
        title={copy.title}
        description={copy.description}
        footer={
          <>
            <Button variant="ghost" disabled={isWorking} onClick={() => setPending(null)}>
              Cancel
            </Button>
            {pending === null ? null : (
              <Button
                variant={pending.kind === "remove" ? "danger" : "primary"}
                loading={isWorking}
                onClick={() => void handleConfirm(pending)}
              >
                {copy.action}
              </Button>
            )}
          </>
        }
      >
        {dialogError === null ? null : (
          <Callout
            tone="danger"
            live
            icon={<Icon icon={AlertCircleIcon} size="sm" />}
            title={dialogError}
          />
        )}
      </Dialog>
    </Stack>
  );
}
