import type { AppError } from "@voxai/core";

/**
 * Structured logging, and the one rule that governs it: a log line carries field
 * *names*, never secret values.
 *
 * JSON lines to stdout, because Render collects stdout and nothing else. No
 * dependency: a logging library here would buy formatting we do not need and a
 * transport we cannot use.
 *
 * ## Why fields are typed rather than a loose record
 *
 * `LogFields` deliberately cannot hold an arbitrary object. A record of
 * `string | number | boolean` means a caller cannot pass a credential bag, a
 * provider response, or a whole job payload "just to have the context" — the three
 * ways a secret reaches a log in practice. Anything richer has to be reduced to
 * named scalars at the call site, which is where someone is actually thinking
 * about what is safe to emit.
 */

export const logLevels = ["trace", "debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof logLevels)[number];

const levelRank = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
} satisfies Record<LogLevel, number>;

export type LogFields = Readonly<Record<string, string | number | boolean>>;

export type Logger = {
  readonly trace: (message: string, fields?: LogFields) => void;
  readonly debug: (message: string, fields?: LogFields) => void;
  readonly info: (message: string, fields?: LogFields) => void;
  readonly warn: (message: string, fields?: LogFields) => void;
  readonly error: (message: string, fields?: LogFields) => void;
  /** A child logger whose fields are merged into every line it writes. */
  readonly child: (fields: LogFields) => Logger;
};

/**
 * Reduces an `AppError` to loggable fields.
 *
 * `cause` is dropped on purpose. It is the one part of an `AppError` that can hold
 * a provider's raw response, and `@voxai/core` documents it as "for logs, never
 * serialised to a client" — but a fetch rejection's cause carries request context,
 * so it does not go into a structured field either. The message and code are what
 * a reader needs; the stack goes to `logThrown` below.
 */
export function errorFields(error: AppError) {
  // Inferred rather than annotated `LogFields`. The annotation would be the broad
  // dictionary the `no-known-value-widening` rule objects to, and it buys nothing:
  // `satisfies` still proves the shape is loggable while the caller keeps the exact
  // keys. The accumulator is mutable because `details` contributes a variable set.
  const fields: Record<string, string | number | boolean> = {};
  if (error.details !== undefined) {
    for (const [key, value] of Object.entries(error.details)) {
      // Prefixed so a detail called `message` cannot overwrite the log's own.
      fields[`detail_${key}`] = value;
    }
  }
  return {
    errorCode: error.code,
    errorMessage: error.message,
    retryable: error.retryable,
    ...fields,
  } satisfies LogFields;
}

/**
 * Reduces an unknown thrown value to loggable fields.
 *
 * For a `catch` at a boundary where the thrown value could be anything. The
 * message and name are kept; nothing else is, because an arbitrary thrown object's
 * enumerable properties are exactly where an SDK puts the request it was making,
 * headers included.
 */
export function thrownFields(cause: unknown) {
  if (cause instanceof Error) {
    return { thrownName: cause.name, thrownMessage: cause.message } satisfies LogFields;
  }
  // Not stringified. A thrown non-Error is usually a provider's parsed response
  // body, and `String(...)` on it is how that body reaches the log.
  return { thrownName: "non_error_throw" } satisfies LogFields;
}

function write(level: LogLevel, message: string, fields: LogFields): void {
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    message,
    ...fields,
  });
  // `process.stdout.write` rather than `console.log`, which the lint config bans
  // repo-wide. Render reads stdout, so this is the transport.
  process.stdout.write(`${line}\n`);
}

/**
 * Builds a logger that drops anything below `minimum`.
 *
 * The filter is on write rather than on construction, so a `trace` call in a hot
 * loop costs one integer comparison in production.
 */
export function createLogger(minimum: LogLevel, base: LogFields = {}): Logger {
  const floor = levelRank[minimum];

  const at =
    (level: LogLevel) =>
    (message: string, fields?: LogFields): void => {
      if (levelRank[level] < floor) return;
      write(level, message, fields === undefined ? base : { ...base, ...fields });
    };

  return {
    trace: at("trace"),
    debug: at("debug"),
    info: at("info"),
    warn: at("warn"),
    error: at("error"),
    child: (fields: LogFields) => createLogger(minimum, { ...base, ...fields }),
  };
}
