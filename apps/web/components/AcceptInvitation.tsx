"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert01Icon, CancelCircleIcon } from "@hugeicons/core-free-icons";
import { Button, Callout, Icon, Row, Stack, Text } from "@voxai/ui";
import { acceptInvitation, declineInvitation } from "../app/accept-invitation/[id]/actions";
import { signOut } from "../lib/auth-client";

/**
 * The buttons under an invitation's details for a signed-in visitor: join or decline for
 * the recipient, and the way out for someone signed in as somebody else.
 *
 * `mode` is decided on the server, where the invitation and the session are both
 * known. This component only carries out what the page chose.
 */

export type AcceptInvitationProps =
  | {
      mode: "accept";
      invitationId: string;
      workspaceName: string;
      /** The signed-in recipient's first name, for "Not Ananya?". */
      firstName: string;
    }
  | {
      mode: "wrong-account";
      signedInAs: string;
      invitedEmail: string;
    };

type Pending = "accept" | "decline" | "sign-out" | null;

export function AcceptInvitation(props: AcceptInvitationProps) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleAccept(invitationId: string): Promise<void> {
    setPending("accept");
    setError(null);
    const result = await acceptInvitation({ invitationId });

    if (result.status === "error") {
      setPending(null);
      setError(result.message);
      return;
    }

    // `refresh` first, for the reason `OnboardingForm` gives: the session now points at
    // a different workspace than the router's cached tree.
    router.refresh();
    router.push("/overview");
  }

  async function handleDecline(invitationId: string): Promise<void> {
    setPending("decline");
    setError(null);
    const result = await declineInvitation({ invitationId });

    if (result.status === "error") {
      setPending(null);
      setError(result.message);
      return;
    }

    // The overview's own `requireWorkspace` sends someone with no workspace on to
    // onboarding, so declining does not need to know which of the two this user is.
    router.refresh();
    router.push("/overview");
  }

  async function handleSignOut(): Promise<void> {
    setPending("sign-out");
    await signOut();
    router.refresh();
    setPending(null);
  }

  if (props.mode === "wrong-account") {
    return (
      <Stack gap="lg">
        <Callout
          tone="warning"
          icon={<Icon icon={Alert01Icon} size="sm" />}
          title={`You are signed in as ${props.signedInAs}`}
        >
          This invitation is for {props.invitedEmail}. Sign out, then sign in or create an account
          with that address.
        </Callout>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={pending === "sign-out"}
          onClick={() => void handleSignOut()}
        >
          Sign out
        </Button>
      </Stack>
    );
  }

  const { invitationId, workspaceName, firstName } = props;
  const isBusy = pending !== null;

  return (
    <Stack gap="md">
      {error === null ? null : (
        <Callout
          tone="danger"
          live
          icon={<Icon icon={CancelCircleIcon} size="sm" />}
          title={error}
        />
      )}

      <Row gap="md">
        <Button
          variant="primary"
          size="lg"
          loading={pending === "accept"}
          disabled={isBusy && pending !== "accept"}
          onClick={() => void handleAccept(invitationId)}
          className="grow basis-56"
        >
          Join {workspaceName}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          loading={pending === "decline"}
          disabled={isBusy && pending !== "decline"}
          onClick={() => void handleDecline(invitationId)}
        >
          Decline
        </Button>
      </Row>

      <Row gap="xs">
        <Text size="sm" tone="muted">
          Not {firstName}?
        </Text>
        <Button
          variant="ghost"
          size="sm"
          loading={pending === "sign-out"}
          disabled={isBusy && pending !== "sign-out"}
          onClick={() => void handleSignOut()}
        >
          Sign out
        </Button>
        <Text size="sm" tone="muted">
          and use the invited address.
        </Text>
      </Row>
    </Stack>
  );
}
