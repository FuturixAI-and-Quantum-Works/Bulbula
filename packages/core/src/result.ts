/**
 * Expected failures as values rather than exceptions.
 *
 * A voice call touches five external services in sequence, and each of them
 * fails routinely: a provider rate-limits, a number is unreachable, an API key
 * expires. Those are outcomes, not bugs, and modelling them as return values
 * means the compiler asks every caller what it plans to do about them.
 *
 * Exceptions stay for genuinely unexpected states, where the honest answer is to
 * crash and let the supervisor restart the worker.
 */

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };

/**
 * The result of an operation that can fail in a way the caller must handle.
 *
 * Discriminated on `ok` rather than on the presence of `error`, so narrowing
 * works with a plain `if` and neither field is optional.
 */
export type Result<T, E = AppError> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E>(error: E): Err<E> {
  return { ok: false, error };
}

/**
 * Error codes. A closed set, because the API maps each one to an HTTP status and
 * a user-facing message, and an unrecognised code would fall through to a
 * generic 500 that tells the user nothing.
 */
export const errorCodes = [
  /** The request body or query failed schema validation. */
  "invalid_input",
  /** No session, or a session that has expired. */
  "unauthenticated",
  /** Authenticated, but not a member of the workspace being addressed. */
  "forbidden",
  /** The addressed record does not exist, or is not visible to this workspace. */
  "not_found",
  /** A uniqueness constraint would be violated, for example a duplicate agent name. */
  "conflict",
  /** The caller exceeded a rate limit. Retryable after a delay. */
  "rate_limited",
  /**
   * A provider credential is missing or invalid, so the operation cannot be
   * attempted. Distinct from `provider_error`, because the fix is for the user to
   * reconnect the provider rather than to retry.
   */
  "credential_missing",
  /** A provider returned an error. Carries the provider's own message. */
  "provider_error",
  /** A provider took too long. Retryable. */
  "provider_timeout",
  /** The operation is not allowed in the record's current state. */
  "invalid_state",
  /** The telephony provider refused or failed the call. */
  "telephony_error",
  /**
   * The provider offers no API for this operation, so the caller has to do it by hand.
   * Distinct from `provider_error`, because nothing failed and retrying cannot help.
   */
  "unsupported",
  /** Something we did not anticipate. Logged with a stack trace. */
  "internal",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

/**
 * A failure with enough structure for the API layer to render it and for the
 * worker to decide whether to retry.
 */
export type AppError = {
  readonly code: ErrorCode;
  /**
   * Shown to the user. Written for someone who did not read our source: say what
   * failed and what to do, never "an error occurred".
   */
  readonly message: string;
  /**
   * Machine-readable context: which provider, which field, which record. Never
   * put a credential or a raw provider response with headers in here, because
   * this is logged and returned over the API.
   */
  readonly details?: Readonly<Record<string, string | number | boolean>>;
  /**
   * Whether trying again unchanged could succeed. The worker reads this to decide
   * between a retry and a dead letter, so it must reflect the real cause: a
   * timeout is retryable, a malformed payload is not.
   */
  readonly retryable: boolean;
  /** The underlying error, for logs. Never serialised to a client. */
  readonly cause?: unknown;
};

/**
 * A mutable `AppError` under construction.
 *
 * Named rather than written inline so the optional properties can be assigned
 * one at a time. Assigning is the only way to leave a property genuinely absent
 * under `exactOptionalPropertyTypes`, where an explicit `undefined` is a
 * different type from a missing key.
 */
type AppErrorDraft = {
  -readonly [Key in keyof AppError]: AppError[Key];
};

/**
 * Builds an `AppError`, defaulting `retryable` from the code.
 *
 * The default exists so a caller cannot forget the flag and silently make a
 * transient failure permanent, which is how a rate limit turns into a lost call.
 */
export function appError(
  code: ErrorCode,
  message: string,
  options?: {
    details?: Readonly<Record<string, string | number | boolean>>;
    retryable?: boolean;
    cause?: unknown;
  },
): AppError {
  const error: AppErrorDraft = {
    code,
    message,
    retryable: options?.retryable ?? defaultRetryable[code],
  };

  // Assigned only when present rather than spread conditionally, so an absent
  // option stays an absent property. Under `exactOptionalPropertyTypes` an
  // explicit `undefined` is a different type from a missing key.
  if (options?.details !== undefined) {
    error.details = options.details;
  }
  if (options?.cause !== undefined) {
    error.cause = options.cause;
  }

  return error;
}

/**
 * Whether each failure is worth trying again.
 *
 * Only the codes whose cause is transient are retryable. `credential_missing` is
 * not, even though it looks like an infrastructure failure, because retrying a
 * call with a revoked API key just burns the queue until someone reconnects the
 * provider.
 */
const defaultRetryable = {
  invalid_input: false,
  unauthenticated: false,
  forbidden: false,
  not_found: false,
  conflict: false,
  rate_limited: true,
  credential_missing: false,
  provider_error: true,
  provider_timeout: true,
  invalid_state: false,
  telephony_error: true,
  unsupported: false,
  internal: false,
} satisfies Record<ErrorCode, boolean>;

/** HTTP status per code, so the API layer never invents one. */
export const httpStatusForError = {
  invalid_input: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  credential_missing: 422,
  provider_error: 502,
  provider_timeout: 504,
  invalid_state: 409,
  telephony_error: 502,
  unsupported: 501,
  internal: 500,
} satisfies Record<ErrorCode, number>;

/**
 * Runs a function that may throw and converts the throw into an `Err`.
 *
 * For the boundary with a library that only signals failure by throwing, such as
 * a provider SDK. Inside our own code, a function that can fail returns a
 * `Result` instead.
 */
export async function tryCatch<T>(
  operation: () => Promise<T>,
  onError: (cause: unknown) => AppError,
): Promise<Result<T>> {
  try {
    return ok(await operation());
  } catch (cause) {
    return err(onError(cause));
  }
}

/** Narrows to the success case, for use in a filter or a guard. */
export function isOk<T, E>(result: Result<T, E>): result is Ok<T> {
  return result.ok;
}

/**
 * Returns the value or throws.
 *
 * Only for a caller that genuinely cannot proceed, such as startup configuration
 * where a missing value means the process should not have started. Reaching for
 * this in a request handler defeats the point of returning a `Result`.
 */
export function unwrapOrThrow<T>(result: Result<T, AppError>): T {
  if (result.ok) {
    return result.value;
  }
  const error = new Error(result.error.message);
  error.cause = result.error;
  throw error;
}
