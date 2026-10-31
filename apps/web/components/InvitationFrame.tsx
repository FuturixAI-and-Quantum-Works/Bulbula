import { Text } from "@voxai/ui";
import { AuthCard } from "./AuthCard";
import { AuthSampleCall } from "./AuthSampleCall";

/**
 * The frame every state of an invitation page shares: the "Invitation" label, the sample
 * call in the aura panel, and the wider column the details need.
 *
 * One component so that the five states the page can be in (not found, closed, signed
 * out, signed in as the recipient, signed in as someone else) cannot drift apart in how
 * they look. They differ in what they say and what they offer, not in their frame.
 */

export type InvitationFrameProps = {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
};

export function InvitationFrame({ title, description, children }: InvitationFrameProps) {
  return (
    <AuthCard
      lead={
        <Text size="xs" eyebrow tone="subtle">
          Invitation
        </Text>
      }
      title={title}
      description={description}
      aside={<AuthSampleCall sample="lead" />}
      asideLabel="A sample call"
      width="invite"
    >
      {children}
    </AuthCard>
  );
}
