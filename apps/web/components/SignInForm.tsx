"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CancelCircleIcon as XCircleIcon } from "@hugeicons/core-free-icons";
import { Button, Callout, Field, Form, Icon, Input, PasswordInput, Stack } from "@voxai/ui";
import { signIn } from "../lib/auth-client";
import { emailProblem, signInPasswordProblem } from "../lib/auth-validation";
import { SocialSignInButtons } from "./SocialSignInButtons";

/**
 * Email-and-password sign in, plus whichever social providers are configured.
 *
 * The `next` path is already validated by the page that renders this, see
 * `lib/next-path.ts`, so by the time it arrives here it is a known-safe in-app path.
 * That check belongs on the server side of the boundary, not in this component,
 * because a client component's props are not a trust boundary.
 *
 * ## One validation system
 *
 * The form is `noValidate`, so the browser never raises its own bubble. A field is
 * checked on submit and again as the user edits it, and the message appears under the
 * field it is about. A failure the server reports, a wrong password, has no field to
 * sit under, so it gets a callout directly above the button: the place the user's eyes
 * are after pressing it.
 */

export type SignInFormProps = {
  /** Where to go after a successful sign in. Already validated by the caller. */
  nextPath: string;
  /** Which social buttons to offer. A provider without credentials fails on redirect. */
  social: { google: boolean; github: boolean };
  /** An address to start with, when an invitation link names one. */
  defaultEmail: string;
};

export function SignInForm({ nextPath, social, defaultEmail }: SignInFormProps) {
  const router = useRouter();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<{ title: string; detail?: string } | null>(null);

  async function handleSubmit(): Promise<void> {
    const emailMessage = emailProblem(email);
    const passwordMessage = signInPasswordProblem(password);
    setEmailError(emailMessage);
    setPasswordError(passwordMessage);
    setServerError(null);

    if (emailMessage !== undefined) {
      emailRef.current?.focus();
      return;
    }
    if (passwordMessage !== undefined) {
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    const result = await signIn.email({ email: email.trim(), password });

    if (result.error !== null) {
      setIsSubmitting(false);
      /*
        Better Auth reports one code for both "no such account" and "wrong password",
        and the wording here deliberately keeps them together. Telling them apart
        lets anyone test which email addresses have accounts on the platform, which
        for a product holding call recordings is worth more to an attacker than it
        is convenient to the user. Any other failure, such as a rate limit, shows
        Better Auth's own message.
      */
      setServerError(
        result.error.code === "INVALID_EMAIL_OR_PASSWORD"
          ? {
              title: "That email and password do not match",
              detail: "Check both, then try again.",
            }
          : {
              title: result.error.message ?? "Could not sign in. Check your details and try again.",
            },
      );
      // Back in the password field with the old value selected, so the retry is one
      // keystroke instead of a select-all first.
      passwordRef.current?.focus();
      passwordRef.current?.select();
      return;
    }

    // `push` then let the destination's own `requireWorkspace` decide: a user with
    // no workspace yet is redirected on to onboarding from there, so this does not
    // need to know which case it is in.
    router.push(nextPath);
  }

  return (
    <Stack gap="xxl">
      <Form noValidate aria-label="Sign in" onSubmit={() => void handleSubmit()}>
        <Field label="Email" required error={emailError}>
          {(control) => (
            <Input
              {...control}
              ref={emailRef}
              type="email"
              // `username` as well as `email`, which is what password managers
              // look for on a sign-in form.
              autoComplete="username"
              autoFocus={defaultEmail === ""}
              placeholder="you@company.com"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (emailError !== undefined) setEmailError(emailProblem(event.target.value));
              }}
            />
          )}
        </Field>

        <Field label="Password" required error={passwordError}>
          {(control) => (
            <PasswordInput
              {...control}
              ref={passwordRef}
              autoComplete="current-password"
              autoFocus={defaultEmail !== ""}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (passwordError !== undefined) {
                  setPasswordError(signInPasswordProblem(event.target.value));
                }
              }}
            />
          )}
        </Field>

        {serverError === null ? null : (
          <Callout
            tone="danger"
            live
            icon={<Icon icon={XCircleIcon} size="sm" />}
            title={serverError.title}
          >
            {serverError.detail}
          </Callout>
        )}

        <Button type="submit" variant="primary" size="lg" fullWidth loading={isSubmitting}>
          Sign in
        </Button>
      </Form>

      <SocialSignInButtons social={social} callbackURL={nextPath} disabled={isSubmitting} />
    </Stack>
  );
}
