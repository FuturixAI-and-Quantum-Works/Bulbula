import { appError, type AppError } from "@voxai/core";

/**
 * The refusal for a booking with no email, from a calendar that cannot book without one.
 *
 * Worded for the model, which reads it as the tool's result: it should ask the caller for
 * an address and try again, not apologise and give up.
 */
export function emailNeeded(providerName: string): AppError {
  return appError(
    "invalid_input",
    `${providerName} needs the caller's email to book. Ask for it, spell it back, then book again.`,
    { retryable: false },
  );
}
