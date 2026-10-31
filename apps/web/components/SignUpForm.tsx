"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Button, Callout, Field, Form, Icon, Input, PasswordInput, Stack } from "@voxai/ui";
import { signUp } from "../lib/auth-client";
import {
  MIN_PASSWORD_LENGTH,
  emailProblem,
  nameProblem,
  newPasswordProblem,
} from "../lib/auth-validation";
import { afterSignUpPath } from "../lib/next-path";
import { SocialSignInButtons } from "./SocialSignInButtons";

/**
 * Creating an account.
 *
 * A new account has no workspace, so this ends at onboarding rather than at the
 * requested path, with one exception: an invitation link goes straight back to the
 * invitation. See `afterSignUpPath`. The `next` path is carried through onboarding, so
 * someone who followed a link to a specific agent, signed up, and created a workspace
 * still lands where they were going.
 *
 * Validation works as it does on sign-in: `noValidate`, then one inline message per
 * field. The password's hint is the rule, and the error replaces it rather than sitting
 * beside it, so the same sentence is never on screen twice.
 */

export type SignUpFormProps = {
  /** Where the user was heading. Already validated by the caller. */
  nextPath: string;
  social: { google: boolean; github: boolean };
  /** An address to start with, when an invitation link names one. */
  defaultEmail: string;
};

export function SignUpForm({ nextPath, social, defaultEmail }: SignUpFormProps) {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState("");
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  async function handleSubmit(): Promise<void> {
    const nameMessage = nameProblem(name);
    const emailMessage = emailProblem(email);
    const passwordMessage = newPasswordProblem(password);
    setNameError(nameMessage);
    setEmailError(emailMessage);
    setPasswordError(passwordMessage);
    setServerError(null);

    if (nameMessage !== undefined) {
      nameRef.current?.focus();
      return;
    }
    if (emailMessage !== undefined) {
      emailRef.current?.focus();
      return;
    }
    if (passwordMessage !== undefined) {
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    const result = await signUp.email({ name: name.trim(), email: email.trim(), password });

    if (result.error !== null) {
      setIsSubmitting(false);
      // A taken address is about the email field, so it is reported under it. Anything
      // else has no field and goes above the button.
      if (result.error.code?.startsWith("USER_ALREADY_EXISTS")) {
        setEmailError("An account with this email already exists. Sign in instead.");
        emailRef.current?.focus();
        return;
      }
      setServerError(
        result.error.message ?? "Could not create the account. Try again in a moment.",
      );
      return;
    }

    // Straight to the next step rather than through `requireWorkspace`'s redirect,
    // which would be a visible hop.
    router.push(afterSignUpPath(nextPath));
  }

  return (
    <Stack gap="xxl">
      <Form noValidate aria-label="Create an account" onSubmit={() => void handleSubmit()}>
        <Field label="Your name" required error={nameError}>
          {(control) => (
            <Input
              {...control}
              ref={nameRef}
              autoComplete="name"
              autoFocus={defaultEmail === ""}
              placeholder="Meera Iyer"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError !== undefined) setNameError(nameProblem(event.target.value));
              }}
            />
          )}
        </Field>

        <Field label="Email" required error={emailError}>
          {(control) => (
            <Input
              {...control}
              ref={emailRef}
              type="email"
              autoComplete="username"
              placeholder="you@company.com"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (emailError !== undefined) setEmailError(emailProblem(event.target.value));
              }}
            />
          )}
        </Field>

        <Field
          label="Password"
          required
          hint={
            passwordError === undefined ? `At least ${MIN_PASSWORD_LENGTH} characters.` : undefined
          }
          error={passwordError}
        >
          {(control) => (
            <PasswordInput
              {...control}
              ref={passwordRef}
              // `new-password`, which is what tells a password manager to offer
              // to generate one rather than autofilling an existing entry.
              autoComplete="new-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (passwordError !== undefined) {
                  setPasswordError(newPasswordProblem(event.target.value));
                }
              }}
            />
          )}
        </Field>

        {serverError === null ? null : (
          <Callout
            tone="danger"
            live
            icon={<Icon icon={AlertCircleIcon} size="sm" />}
            title={serverError}
          />
        )}

        <Button type="submit" variant="primary" size="lg" fullWidth loading={isSubmitting}>
          Create account
        </Button>
      </Form>

      <SocialSignInButtons
        social={social}
        callbackURL={afterSignUpPath(nextPath)}
        disabled={isSubmitting}
      />
    </Stack>
  );
}
