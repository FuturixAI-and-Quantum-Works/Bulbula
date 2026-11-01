"use client";

import { useState } from "react";
import { Clock01Icon, Link01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Card,
  Divider,
  Field,
  Form,
  Heading,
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
import { cancelInvitation, inviteMember } from "../app/(dashboard)/settings/workspace/actions";
import { emailProblem } from "../lib/auth-validation";
import { INVITATION_PATH_PREFIX } from "../lib/next-path";
import { roleLabel, roleTone } from "./WorkspaceMembers";

/**
 * Inviting people, with the link as the way they get the invitation.
 *
 * This deployment sends no email, so "invite" means "create a link": the invitation is
 * recorded, and the inviter hands the link over themselves. The link is therefore the
 * primary object here. A toast announces it the moment it exists, with its expiry and a Copy
 * link action, and every pending invitation keeps the same action, so a link missed in the
 * toast is one click to recover rather than a cancel-and-reinvite.
 *
 * The link is built from the browser's own origin, so it is right behind a tunnel, a
 * preview deploy, or a custom domain without an `APP_URL` round trip.
 */

export type InvitationRow = {
  id: string;
  email: string;
  role: string | null;
  expiresAt: Date;
};

export type WorkspaceInvitesProps = {
  invitations: readonly InvitationRow[];
  canManage: boolean;
};

const ASSIGNABLE_ROLES = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
] as const;

/** The link a recipient opens, from the page's own origin. */
function invitationUrl(invitationId: string): string {
  return `${window.location.origin}${INVITATION_PATH_PREFIX}${invitationId}`;
}

/**
 * A day as "7 Nov", read in UTC and in a fixed locale. The server and the browser render
 * this component, and a day formatted in each one's own zone and language could differ and
 * fail hydration.
 */
const SHORT_DAY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

const LONG_DAY = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  year: "numeric",
});

export function WorkspaceInvites({ invitations, canManage }: WorkspaceInvitesProps) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("member");
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [isInviting, setIsInviting] = useState(false);
  /** Which pending row has an action in flight. */
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleInvite(): Promise<void> {
    const problem = emailProblem(email);
    setEmailError(problem);
    if (problem !== undefined) {
      return;
    }

    setIsInviting(true);
    const result = await inviteMember({ email, role });
    setIsInviting(false);

    if (result.status === "error") {
      setEmailError(result.message);
      return;
    }

    setEmail("");
    // The link is in the Pending invitations list from here on, so the toast only needs to
    // hand it over once: its action copies it, and the row's Copy link does the same later.
    toast.success(`Link ready for ${result.email}`, {
      description: `Works only for that address. Expires ${LONG_DAY.format(result.expiresAt)}.`,
      action: { label: "Copy link", onClick: () => void handleCopyLink(result.invitationId) },
    });
  }

  async function handleCopyLink(invitationId: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(invitationUrl(invitationId));
      toast.success("Invite link copied");
    } catch {
      toast.error("Could not copy the link", {
        description: "Your browser blocked clipboard access.",
      });
    }
  }

  async function handleCancel(invitationId: string, invitedEmail: string): Promise<void> {
    setBusyId(invitationId);
    const result = await cancelInvitation({ invitationId });
    setBusyId(null);

    if (result.status === "error") {
      toast.error("Could not cancel that invitation", { description: result.message });
      return;
    }
    toast.success(`Invitation for ${invitedEmail} cancelled`);
  }

  if (!canManage) {
    return (
      <Text size="sm" tone="muted">
        Only an owner or admin can invite or remove people.
      </Text>
    );
  }

  return (
    <Card as="section" aria-labelledby="workspace-invite-heading">
      <Stack gap="lg">
        <Stack gap="xs">
          <Heading level={2} size="sm" id="workspace-invite-heading">
            Invite people
          </Heading>
          <Text size="sm" tone="muted" prose>
            Bulbula does not send email. Create a link for the person and send it to them yourself.
          </Text>
        </Stack>

        <Form noValidate onSubmit={() => void handleInvite()}>
          {/*
            `stackOnMobile` so the controls and the button sit in a row on a laptop and
            stack at 390px, where three side by side would leave the email field about
            forty pixels wide.
          */}
          <Row gap="md" align="start" stackOnMobile wrap={false}>
            <Field label="Email address" required error={emailError} className="grow">
              {(control) => (
                <Input
                  {...control}
                  type="email"
                  value={email}
                  placeholder="teammate@example.com"
                  autoComplete="off"
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (emailError !== undefined) setEmailError(undefined);
                  }}
                />
              )}
            </Field>

            <Field label="Role">
              {(control) => (
                <Select
                  {...control}
                  value={role}
                  wrapperClassName="md:w-32"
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

            {/* Level with the controls, not the labels above them. */}
            <Button
              type="submit"
              variant="primary"
              loading={isInviting}
              startIcon={<Icon icon={Link01Icon} />}
              className="shrink-0 md:mt-7"
            >
              Create link
            </Button>
          </Row>
        </Form>

        <Divider subtle />

        <Stack gap="sm">
          <Heading level={3} size="sm" tone="muted" weight="medium">
            Pending invitations
          </Heading>

          {invitations.length === 0 ? (
            <Text size="sm" tone="muted">
              No one is waiting to join. Links you create show up here until they are used.
            </Text>
          ) : (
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
                        {roleLabel(invitation.role ?? "member")}
                      </Badge>
                    </TableCell>
                    <TableCell nowrap>
                      {invitation.expiresAt.getTime() < Date.now() ? (
                        <Badge
                          tone="warning"
                          size="sm"
                          startIcon={<Icon icon={Clock01Icon} size="sm" />}
                        >
                          Expired
                        </Badge>
                      ) : (
                        <Text as="span" size="data" mono tone="muted">
                          {SHORT_DAY.format(invitation.expiresAt)}
                        </Text>
                      )}
                    </TableCell>
                    <TableCell align="end">
                      <Row gap="xs" justify="end" wrap={false}>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleCopyLink(invitation.id)}
                        >
                          Copy link
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={busyId === invitation.id}
                          onClick={() => void handleCancel(invitation.id, invitation.email)}
                        >
                          Revoke
                        </Button>
                      </Row>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
