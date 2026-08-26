"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Divider, Field, Form, HelpText, Input, Row, Stack } from "@voxai/ui";
import { signIn } from "../lib/auth-client";

/**
 * Email-and-password sign in, plus whichever social providers are configured.
 *
 * The `next` path is already validated by the page that renders this — see
 * `lib/next-path.ts` — so by the time it arrives here it is a known-safe in-app
 * path. That check belongs on the server side of the boundary, not in this
 * component, because a client component's props are not a trust boundary.
 */

export type SignInFormProps = {
  /** Where to go after a successful sign in. Already validated by the caller. */
  nextPath: string;
  /** Which social buttons to offer. A provider without credentials fails on redirect. */
  social: { google: boolean; github: boolean };
};

export function SignInForm({ nextPath, social }: SignInFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(): Promise<void> {
    setIsSubmitting(true);
    setError(null);

    const result = await signIn.email({ email, password });

    if (result.error !== null) {
      setIsSubmitting(false);
      /*
        The message comes from Better Auth rather than being written here, and
        deliberately does not distinguish "no such account" from "wrong password".
        Telling them apart lets anyone test which email addresses have accounts on
        the platform, which for a product holding call recordings is worth more to
        an attacker than it is convenient to the user.
      */
      setError(result.error.message ?? "Could not sign in. Check your details and try again.");
      return;
    }

    // `push` then let the destination's own `requireWorkspace` decide: a user with
    // no workspace yet is redirected on to onboarding from there, so this does not
    // need to know which case it is in.
    router.push(nextPath);
  }

  const hasSocial = social.google || social.github;

  return (
    <Stack gap="lg">
      {hasSocial ? (
        <>
          <Stack gap="sm">
            {social.google ? (
              <Button
                variant="secondary"
                fullWidth
                disabled={isSubmitting}
                onClick={() => {
                  // A full-page redirect to the provider, so there is nothing to
                  // await and no result to handle: the browser leaves this page.
                  // `callbackURL` is where the provider sends the user back to.
                  void signIn.social({ provider: "google", callbackURL: nextPath });
                }}
              >
                Continue with Google
              </Button>
            ) : null}
            {social.github ? (
              <Button
                variant="secondary"
                fullWidth
                disabled={isSubmitting}
                onClick={() => {
                  void signIn.social({ provider: "github", callbackURL: nextPath });
                }}
              >
                Continue with GitHub
              </Button>
            ) : null}
          </Stack>
          <Divider label="or" subtle />
        </>
      ) : null}

      <Form onSubmit={() => void handleSubmit()}>
        <Stack gap="lg">
          <Field label="Email" required>
            {(control) => (
              <Input
                {...control}
                type="email"
                // `username` as well as `email`, which is what password managers
                // look for on a sign-in form.
                autoComplete="username"
                // The first field on the page a user came here to fill in.
                autoFocus
                placeholder="you@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
          </Field>

          <Field label="Password" required>
            {(control) => (
              <Input
                {...control}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}
          </Field>

          {error === null ? null : (
            // `role="alert"` so the failure is announced when it appears. It sits
            // above the button rather than below, because a screen reader user
            // tabbing back from the button meets it on the way.
            <HelpText tone="error" role="alert">
              {error}
            </HelpText>
          )}

          <Row gap="sm" justify="end">
            <Button type="submit" variant="primary" fullWidth loading={isSubmitting}>
              Sign in
            </Button>
          </Row>
        </Stack>
      </Form>
    </Stack>
  );
}
