import { z } from "zod";

/**
 * The checks the sign-in and sign-up forms run before asking the server.
 *
 * Each returns the message to show under the field, or `undefined` when the value is
 * fine. They are the only validation the forms do: the forms switch the browser's own
 * validation off, so a rule lives here once and speaks in one voice instead of a native
 * bubble and a custom message arguing about the same field.
 *
 * Matches the server's `minPasswordLength` in `lib/auth.ts`. Duplicating the number
 * saves a user typing nine characters, submitting, and being told by a round trip. The
 * server's check is still the one that decides.
 */
export const MIN_PASSWORD_LENGTH = 10;

const emailSchema = z.string().email();

export function emailProblem(email: string): string | undefined {
  const trimmed = email.trim();
  if (trimmed === "") {
    return "Enter your email address.";
  }
  if (!emailSchema.safeParse(trimmed).success) {
    return "That does not look like an email address.";
  }
  return undefined;
}

/** Sign-in only checks that something was typed. The server knows the rest. */
export function signInPasswordProblem(password: string): string | undefined {
  return password === "" ? "Enter your password." : undefined;
}

export function newPasswordProblem(password: string): string | undefined {
  if (password === "") {
    return "Choose a password.";
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters. This one has ${password.length}.`;
  }
  return undefined;
}

export function nameProblem(name: string): string | undefined {
  return name.trim() === "" ? "Enter your name." : undefined;
}
