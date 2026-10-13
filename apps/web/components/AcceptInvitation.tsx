"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Button, Callout, Icon, Stack } from "@voxai/ui";
import { acceptInvitation } from "../app/accept-invitation/[id]/actions";
import { signOut } from "../lib/auth-client";

/**
 * The join button on an invitation for the signed-in recipient, and the way out for a
 * signed-in user who is not.
 *
 * `mode` is decided on the server, where the invitation and the session are both
 * known. This component only carries out what the page chose.
 */

export type AcceptInvitationProps =
  | {
      mode: "accept";
      invitationId: string;
      workspaceName: string;
    }
  | {
      mode: "wrong-account";
      signedInAs: string;
      invitedEmail: string;
    };

export function AcceptInvitation(props: AcceptInvitationProps) {
  const router = useRouter();
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAccept(invitationId: string): Promise<void> {
    setIsWorking(true);
    setError(null);
    const result = await acceptInvitation({ invitationId });

    if (result.status === "error") {
      setIsWorking(false);
      setError(result.message);
      return;
    }

    // `refresh` first, for the reason `OnboardingForm` gives: the session now points at
    // a different workspace than the router's cached tree.
    router.refresh();
    router.push("/overview");
  }

  async function handleSignOut(): Promise<void> {
    setIsWorking(true);
    await signOut();
    router.refresh();
    setIsWorking(false);
  }

  if (props.mode === "wrong-account") {
    return (
      <Stack gap="lg">
        <Callout
          tone="warning"
          icon={<Icon icon={AlertCircleIcon} size="sm" />}
          title={`You are signed in as ${props.signedInAs}`}
        >
          This invitation is for {props.invitedEmail}. Sign out, then sign in or create an account
          with that address.
        </Callout>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={isWorking}
          onClick={() => void handleSignOut()}
        >
          Sign out
        </Button>
      </Stack>
    );
  }

  const { invitationId, workspaceName } = props;

  return (
    <Stack gap="lg">
      {error === null ? null : (
        <Callout
          tone="danger"
          live
          icon={<Icon icon={AlertCircleIcon} size="sm" />}
          title={error}
        />
      )}
      <Button
        variant="primary"
        size="lg"
        fullWidth
        loading={isWorking}
        onClick={() => void handleAccept(invitationId)}
      >
        Join {workspaceName}
      </Button>
    </Stack>
  );
}
