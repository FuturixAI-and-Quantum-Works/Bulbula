import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Text } from "@voxai/ui";
import { AuthCard } from "../../components/AuthCard";
import { SignUpForm } from "../../components/SignUpForm";
import { enabledSocialProviders } from "../../lib/env";
import { safeNextPath } from "../../lib/next-path";
import { getSession } from "../../lib/session";

export const metadata: Metadata = { title: "Create an account" };

/**
 * Sign up.
 *
 * Carries `next` through the same way sign-in does, validated the same way, so a
 * user who followed a link, discovered they had no account, signed up, and created a
 * workspace still ends up where they were going.
 */
export default async function SignUpPage({ searchParams }: PageProps<"/sign-up">) {
  const { next } = await searchParams;
  const nextPath = safeNextPath(next);

  const session = await getSession();
  if (session !== null) {
    // Already signed in. Whether they have a workspace yet is not this page's
    // business — the destination's own `requireWorkspace` decides that, and sends
    // them to onboarding if not.
    redirect(nextPath);
  }

  return (
    <AuthCard
      title="Create an account"
      description="You will pick a workspace name next, then connect a provider to place your first call."
      footer={
        <Text size="sm" tone="muted">
          Already have an account?{" "}
          <Link href={`/sign-in?next=${encodeURIComponent(nextPath)}`}>Sign in</Link>
        </Text>
      }
    >
      <SignUpForm nextPath={nextPath} social={enabledSocialProviders()} />
    </AuthCard>
  );
}
