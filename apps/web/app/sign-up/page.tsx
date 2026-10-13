import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Text, TextLink } from "@voxai/ui";
import { AuthCard } from "../../components/AuthCard";
import { SignUpForm } from "../../components/SignUpForm";
import { enabledSocialProviders } from "../../lib/env";
import { prefillEmail, safeNextPath } from "../../lib/next-path";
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
  const { next, email } = await searchParams;
  const nextPath = safeNextPath(next);

  const session = await getSession();
  if (session !== null) {
    // Already signed in. Whether they have a workspace yet is not this page's
    // business: the destination's own `requireWorkspace` decides that, and sends
    // them to onboarding if not.
    redirect(nextPath);
  }

  const defaultEmail = prefillEmail(email);

  return (
    <AuthCard
      title="Create an account"
      description="Next you will name a workspace. Then connect your own providers and place a first call."
      footer={
        <Text size="sm" tone="muted">
          Already have an account?{" "}
          <TextLink
            as={Link}
            variant="inline"
            tone="accent"
            href={`/sign-in?next=${encodeURIComponent(nextPath)}${
              defaultEmail === "" ? "" : `&email=${encodeURIComponent(defaultEmail)}`
            }`}
          >
            Sign in
          </TextLink>
        </Text>
      }
    >
      <SignUpForm
        nextPath={nextPath}
        social={enabledSocialProviders()}
        defaultEmail={defaultEmail}
      />
    </AuthCard>
  );
}
