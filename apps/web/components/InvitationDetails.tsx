import { Alert01Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { Avatar, Badge, Card, DescriptionList, Icon, Row, Stack, Text, Timestamp } from "@voxai/ui";

/**
 * What an invitation grants, laid out so the recipient can check it before agreeing:
 * which workspace, who asked, what role, and how long the link lasts. When the visitor is
 * signed in, it also says which account they are in and whether that is the invited one.
 *
 * Presentational and server-safe. The page has already decided which state it is in; this
 * only lays the facts out.
 */

export type InvitationDetailsProps = {
  workspaceName: string;
  inviterName: string;
  role: string;
  expiresAt: Date;
  /** The signed-in visitor, when there is one. Omit for a visitor with no session. */
  signedIn?: { email: string; matchesInvitation: boolean };
};

/** What each role can do, in the words the members page uses for the same roles. */
function roleSummary(role: string): string {
  if (role === "owner") {
    return "Owners can do everything in the workspace, including deleting it.";
  }
  if (role === "admin") {
    return "Admins can change workspace settings, invite people, and remove members.";
  }
  return "Members can build agents and place calls. Only owners and admins change workspace settings or invite people.";
}

function roleName(role: string): string {
  return role.charAt(0).toLocaleUpperCase() + role.slice(1);
}

/**
 * Link expiry in UTC, spelled out. The page renders for a visitor who may have no account
 * and so no workspace timezone, and formatting in the server's zone would be a different
 * wrong answer for each visitor.
 */
function formatExpiry(expiresAt: Date) {
  const short = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  }).format(expiresAt);
  const long = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    hourCycle: "h23",
    timeZone: "UTC",
  }).format(expiresAt);
  return { short: `${short} UTC`, long: `${long} UTC` };
}

export function InvitationDetails({
  workspaceName,
  inviterName,
  role,
  expiresAt,
  signedIn,
}: InvitationDetailsProps) {
  const expiry = formatExpiry(expiresAt);

  const items = [
    {
      term: "Workspace",
      value: (
        <Row gap="sm" wrap={false}>
          <Avatar subject="workspace" size="sm" name={workspaceName} decorative />
          <Text as="span" weight="medium">
            {workspaceName}
          </Text>
        </Row>
      ),
    },
    {
      term: "Invited by",
      value: (
        <Row gap="sm" wrap={false}>
          <Avatar subject="person" size="sm" name={inviterName} decorative />
          <Text as="span">{inviterName}</Text>
        </Row>
      ),
    },
    {
      term: "Your role",
      value: (
        <Stack gap="sm" align="start">
          <Badge tone="info">{roleName(role)}</Badge>
          <Text size="sm" tone="muted">
            {roleSummary(role)}
          </Text>
        </Stack>
      ),
    },
    ...(signedIn === undefined
      ? []
      : [
          {
            term: "Signed in as",
            value: (
              <Stack gap="xs">
                <Text as="span" mono>
                  {signedIn.email}
                </Text>
                <Row as="span" gap="xs" wrap={false} align="start">
                  <Text
                    as="span"
                    size="xs"
                    tone={signedIn.matchesInvitation ? "success" : "warning"}
                    className="mt-px"
                  >
                    <Icon icon={signedIn.matchesInvitation ? CheckmarkCircle02Icon : Alert01Icon} />
                  </Text>
                  <Text
                    as="span"
                    size="xs"
                    tone={signedIn.matchesInvitation ? "success" : "warning"}
                  >
                    {signedIn.matchesInvitation
                      ? "Matches the invited address"
                      : "Not the invited address"}
                  </Text>
                </Row>
              </Stack>
            ),
          },
        ]),
    {
      term: "Link works until",
      value: (
        <Text as="span" mono>
          <Timestamp
            dateTime={expiresAt.toISOString()}
            relative={expiry.short}
            absolute={expiry.long}
          />
        </Text>
      ),
    },
  ];

  return (
    <Card as="section" aria-label="Invitation details">
      <DescriptionList items={items} layout="rows" />
    </Card>
  );
}
