/**
 * Structured logging.
 *
 * ## The rule this module exists to enforce
 *
 * **A credential, token, or signature never reaches a log.** `AGENTS.md` §5 states
 * it, and stating it is not enough: the natural way to log an error is to spread its
 * fields, and an `AppError`'s `cause` is typed `unknown` and routinely holds a
 * provider's `Response` — headers included. So `cause` is deliberately unreachable
 * from here. `logError` reads an `AppError`'s `code`, `message`, `retryable`, and
 * `details`, and nothing else. `details` is safe by its own contract: it is declared
 * as scalars only and documented as returned over the API.
 *
 * That leaves one hole, which is why `redactUrl` exists: a media stream URL carries
 * its auth token in the query string, and URLs get logged constantly.
 *
 * ## Why JSON lines rather than a logging library
 *
 * Render ingests stdout and parses JSON objects into structured fields, so a line of
 * JSON gets everything a hosted logger would give without a dependency in the hot
 * path of every call. `console` is banned by lint (`no-console`), correctly — it is
 * how an unstructured `console.log(credentials)` gets in — so this module owns the
 * one sanctioned write to stdout.
 */

/** What a log line may carry. Scalars only, mirroring `AppError.details`. */
export type LogFields = Readonly<Record<string, string | number | boolean>>;

const levels = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof levels)[number];

const levelRank = { debug: 0, info: 1, warn: 2, error: 3 } satisfies Record<LogLevel, number>;

/**
 * Mutable so `configureLogging` can raise the floor at startup, after `readEnv`.
 *
 * Module-level rather than threaded through every call site: logging is used by the
 * conversation loop, the HTTP layer, and the shutdown path, and passing a logger into
 * all of them buys nothing when there is exactly one.
 */
let threshold: LogLevel = "info";

export function configureLogging(level: LogLevel): void {
  threshold = level;
}

/**
 * Strips the query string from a URL before it is logged.
 *
 * Media stream URLs carry their auth token as a query parameter, because that is the
 * only place a telephony provider will carry one — it dials a URL and offers no
 * header hook. Which means the single most-logged string in this service (`the
 * provider connected to X`) contains a live credential. The path is kept because it
 * identifies the call; everything after `?` is dropped wholesale rather than
 * filtered by parameter name, so a parameter added later cannot leak by default.
 */
export function redactUrl(value: string): string {
  const queryStart = value.indexOf("?");
  return queryStart === -1 ? value : `${value.slice(0, queryStart)}?<redacted>`;
}

function write(level: LogLevel, message: string, fields?: LogFields): void {
  if (levelRank[level] < levelRank[threshold]) return;

  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    message,
    ...fields,
  });

  // `process.stdout.write` rather than `console.log`: `no-console` is an error
  // repo-wide, and this module is the reason the rule can stay on everywhere else.
  // Errors go to stdout too rather than stderr, so a call's lines stay in one
  // ordered stream — interleaving two streams makes a failure impossible to read
  // against the turns that preceded it.
  process.stdout.write(`${line}\n`);
}

export const log = {
  debug: (message: string, fields?: LogFields) => write("debug", message, fields),
  info: (message: string, fields?: LogFields) => write("info", message, fields),
  warn: (message: string, fields?: LogFields) => write("warn", message, fields),
  error: (message: string, fields?: LogFields) => write("error", message, fields),
};

/**
 * A shape carrying the fields of an `AppError` that are safe to log.
 *
 * Declared structurally rather than importing `AppError` so that `cause` is not just
 * unused but *unrepresentable* here. Passing a full `AppError` still typechecks —
 * extra properties on a value are fine — and `cause` is then impossible to read.
 */
export type LoggableError = {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: Readonly<Record<string, string | number | boolean>>;
};

/**
 * Logs an `AppError` without its `cause`.
 *
 * The omission is the entire point. `cause` holds whatever the failing layer had to
 * hand — a `fetch` rejection whose `Request` carries an `Authorization` header, a
 * provider `Response`, a Zod error over a payload containing conversation content.
 * None of it can be logged safely, and none of it is needed to diagnose a call:
 * `code` says what class of failure, `message` is already written for a human, and
 * `details` names the provider and field.
 */
export function logError(message: string, error: LoggableError, fields?: LogFields): void {
  write("error", message, {
    ...fields,
    ...error.details,
    errorCode: error.code,
    errorMessage: error.message,
    retryable: error.retryable,
  });
}
