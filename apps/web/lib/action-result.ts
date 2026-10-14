import type { z } from "zod";

/**
 * What a dashboard action returns, and the conversions from a failed Zod parse into it.
 *
 * Pure and client-safe: it imports only Zod's types, so a client component can name these
 * types without pulling a server action file into its bundle.
 */

/**
 * Field errors keyed by dotted path, matching the payload shape:
 * `name`, `systemPrompt`, `config.synthesizer.voiceId`.
 *
 * A flat map rather than a nested tree because the builder looks each field up by
 * the path it already knows, and a tree would mean walking it at every `Field`.
 */
export type FieldErrors = Record<string, string>;

export type ActionError = {
  readonly status: "error";
  readonly message: string;
  readonly field?: string;
};

/**
 * Validation failed. `fieldErrors` is what reaches the individual `Field`s; `message` is
 * the summary, because a user whose error is on a tab they cannot see needs to be told
 * something happened.
 */
export type ActionInvalid = {
  readonly status: "invalid";
  readonly message: string;
  readonly fieldErrors: FieldErrors;
};

/** A mutation's result: its own success members, or an error the form shows. */
export type ActionResult<Success> = Success | ActionError;

/** The same, for forms that mark individual fields from a failed parse. */
export type FormActionResult<Success> = Success | ActionInvalid | ActionError;

/**
 * Zod issues flattened onto the dotted paths the form uses.
 *
 * Only the first issue per path is kept. A field showing two contradictory
 * messages at once is worse than showing the more specific one, and Zod reports
 * its issues in schema order, so the first is the closest to the root cause.
 */
export function fieldErrorsFrom(issues: readonly z.core.$ZodIssue[]) {
  const errors = new Map<string, string>();
  for (const issue of issues) {
    const path = issue.path.join(".");
    // `Map` rather than an object literal: first-write-wins is one `has` check,
    // and the return type is inferred rather than annotated as an open dictionary.
    if (!errors.has(path)) {
      errors.set(path, issue.message);
    }
  }
  return Object.fromEntries(errors) satisfies FieldErrors;
}

export type FirstIssue<Field extends string> = {
  readonly message: string;
  /** Absent when the issue is on a field the form does not render. */
  readonly field: Field | undefined;
};

/**
 * The first validation problem, as a message and the field it belongs to.
 *
 * With `withPath`, the message is prefixed with the issue's dotted path, for forms whose
 * input has no single field to mark, such as a contact list.
 *
 * Zod reports a path of `PropertyKey` segments, and only the fields a form actually
 * renders can be marked. So the caller passes the names it knows and this matches against
 * them by identity — which also means a schema growing a nested field cannot silently
 * produce a `field` no input carries. `find` compares with `===`, so no runtime `typeof`
 * check is needed to establish that the segment is one of them.
 */
export function firstIssue<Field extends string>(
  issues: readonly z.core.$ZodIssue[],
  options: {
    readonly fallback: string;
    readonly fields?: readonly Field[];
    readonly withPath?: boolean;
  },
): FirstIssue<Field> {
  const issue = issues[0];
  const [segment] = issue?.path ?? [];
  const message =
    options.withPath === true && issue !== undefined
      ? `${issue.path.join(".")}: ${issue.message}`
      : (issue?.message ?? options.fallback);
  return {
    message,
    field: options.fields?.find((candidate) => candidate === segment),
  };
}

/** `ActionError` while it is being built: mutable, so `field` can be assigned or left out. */
type ActionErrorDraft = { status: "error"; message: string; field?: string };

/**
 * Builds the failure result, attaching `field` only when there is one.
 *
 * Two statements rather than a spread, which is what the omission actually is: `field`
 * left absent and `field: undefined` are different types under `exactOptionalPropertyTypes`.
 */
export function actionError(message: string, field?: string): ActionError {
  const result: ActionErrorDraft = { status: "error", message };
  if (field !== undefined) {
    result.field = field;
  }
  return result;
}
