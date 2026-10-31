import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TextLink } from "@voxai/ui";
import { AuthCard } from "../../components/AuthCard";
import { AuthSampleCall } from "../../components/AuthSampleCall";
import { SignInForm } from "../../components/SignInForm";
import { enabledSocialProviders } from "../../lib/env";
import { prefillEmail, safeNextPath } from "../../lib/next-path";
import { getSession } from "../../lib/session";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Sign in.
 *
 * Outside the dashboard route group, so it renders without the shell: there is no
 * workspace to build a sidebar around yet.
 *
 * Two things this page owes the rest of the app. It honours `next`, which is how
 * `session.ts` sends someone back to the agent they were trying to open, and it
 * validates it first: the parameter is user input, and following it unchecked is an
 * open redirect. See `lib/next-path.ts`.
 *
 * `getSession` rather than `requireSession`, because requiring a session on the
 * sign-in page would redirect it to itself.
 *
 * There is no "forgot password" link. This deployment sends no email, so a reset link
 * could never arrive, and a control that cannot work is worse than none.
 */
export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { next, email } = await searchParams;
  const nextPath = safeNextPath(next);

  // An already-signed-in user landing here has almost certainly used a stale
  // bookmark. Sending them on is better than showing a form that would sign them
  // into the account they are already in.
  const session = await getSession();
  if (session !== null) {
    redirect(nextPath);
  }

  // An invitation link names the address it was issued to. Only a prefill: the form
  // still takes whatever the user types.
  const defaultEmail = prefillEmail(email);

  return (
    <AuthCard
      title="Sign in"
      description="Pick up where you left off with your agents and calls."
      aside={<AuthSampleCall sample="clinic" />}
      asideLabel="A sample call"
      footer={
        <>
          New here?{" "}
          {/*
            The destination carries `next` on, so signing up instead of in does not
            lose where the user was originally going.
          */}
          <TextLink
            as={Link}
            variant="inline"
            tone="accent"
            href={`/sign-up?next=${encodeURIComponent(nextPath)}${
              defaultEmail === "" ? "" : `&email=${encodeURIComponent(defaultEmail)}`
            }`}
          >
            Create an account
          </TextLink>
        </>
      }
    >
      <SignInForm
        nextPath={nextPath}
        social={enabledSocialProviders()}
        defaultEmail={defaultEmail}
      />
    </AuthCard>
  );
}
