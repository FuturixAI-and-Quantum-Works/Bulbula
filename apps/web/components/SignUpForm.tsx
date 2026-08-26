"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Divider, Field, Form, HelpText, Input, Row, Stack } from "@voxai/ui";
import { signIn, signUp } from "../lib/auth-client";

/**
 * Creating an account.
 *
 * A new account has no workspace, so this always ends at onboarding rather than at
 * the requested path. The `next` path is still carried through: onboarding hands it
 * on once the workspace exists, so someone who followed a link to a specific agent,
 * signed up, and created a workspace still lands where they were going.
 */

export type SignUpFormProps = {
  /** Where the user was heading. Already validated by the caller. */
  nextPath: string;
  social: { google: boolean; github: boolean };
};

/**
 * Matches the server's `minPasswordLength`. Duplicating the number is not ideal, but
 * the alternative is a user typing eight characters, submitting, and being told by
 * the server — the check exists here to save that round trip, and the server's is
 * still the one that decides.
 */
const MIN_PASSWORD_LENGTH = 10;

export function SignUpForm({ nextPath, social }: SignUpFormProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shown under the field as guidance, and as an error only once the user has
  // typed enough to mean it. Validating on the first keystroke marks a field
  // invalid before anyone could possibly have finished with it.
  const isPasswordTooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;

  async function handleSubmit(): Promise<void> {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const result = await signUp.email({ name, email, password });

    if (result.error !== null) {
      setIsSubmitting(false);
      setError(result.error.message ?? "Could not create the account. Try again in a moment.");
      return;
    }

    /*
      Straight to onboarding, carrying the original destination. A brand new account
      has no organization, so `requireWorkspace` would bounce any dashboard route
      here anyway — going directly avoids a visible redirect hop.
    */
    router.push(`/onboarding?next=${encodeURIComponent(nextPath)}`);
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
                  // Social sign-up and sign-in are the same call: the provider
                  // creates the account if it does not exist. The callback goes to
                  // onboarding for the same reason as above.
                  void signIn.social({ provider: "google", callbackURL: "/onboarding" });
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
                  void signIn.social({ provider: "github", callbackURL: "/onboarding" });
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
          <Field label="Your name" required>
            {(control) => (
              <Input
                {...control}
                autoComplete="name"
                autoFocus
                placeholder="Alex Chen"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>

          <Field label="Work email" required>
            {(control) => (
              <Input
                {...control}
                type="email"
                autoComplete="username"
                placeholder="you@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
          </Field>

          <Field
            label="Password"
            hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
            error={
              isPasswordTooShort ? `Use at least ${MIN_PASSWORD_LENGTH} characters.` : undefined
            }
            required
          >
            {(control) => (
              <Input
                {...control}
                type="password"
                // `new-password`, which is what tells a password manager to offer
                // to generate one rather than autofilling an existing entry.
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}
          </Field>

          {error === null ? null : (
            <HelpText tone="error" role="alert">
              {error}
            </HelpText>
          )}

          <Row gap="sm" justify="end">
            <Button type="submit" variant="primary" fullWidth loading={isSubmitting}>
              Create account
            </Button>
          </Row>
        </Stack>
      </Form>
    </Stack>
  );
}
