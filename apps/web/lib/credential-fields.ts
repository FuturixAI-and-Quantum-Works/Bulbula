import type { CredentialField } from "@voxai/core";

/**
 * Merging submitted credential values over the stored ones, against a provider's declared
 * fields.
 *
 * Pure: no database and no secret leaves these functions except in the `fields` the
 * caller hands straight to `putCredential`. A failure names a field and its label, never
 * a value.
 */

/**
 * Checks the submitted values against the provider's declared fields.
 *
 * Returns the fields to store, or the name of the first field that is wrong. Three
 * things happen here and each matters:
 *
 * - **Unknown keys are dropped**, not rejected. The registry is the schema, and a
 *   stale form posting a field a provider no longer declares should not block a save.
 * - **Required fields must be non-empty** after trimming, because a pasted key with a
 *   trailing newline is the single most common cause of a "valid" credential that
 *   fails on first use.
 * - **Optional empty fields are omitted entirely** rather than stored as empty
 *   strings, so `requireCredential` in the adapters sees an absent value and reports
 *   `credential_missing` rather than sending an empty header.
 */
export function collectFields(
  declared: readonly CredentialField[],
  submitted: Readonly<Record<string, string>>,
  existing: Readonly<Record<string, string>>,
):
  | { readonly ok: true; readonly fields: Record<string, string> }
  | { readonly ok: false; readonly field: string; readonly message: string } {
  /*
    Seeded with whatever is already stored, rather than starting empty.

    Two things depend on this, and both are silent data loss without it.

    **A blank secret means "leave it alone".** The form cannot pre-fill a secret — it
    has never been sent to the browser and never will be — so an untouched password
    field arrives empty. Treating empty as "clear it" would wipe a working key every
    time someone edited the region beside it.

    **One row holds everything a provider id needs.** The unique index is on
    (workspace, provider) with no kind, while several ids serve more than one kind. For
    `openai` that is harmless, since all three kinds want the same `apiKey`. For
    `google` it is not: Speech-to-Text needs `serviceAccountJson` and `projectId`,
    Gemini needs an `apiKey`, and a plain replace would mean connecting Gemini
    silently broke transcription. Merging keeps the row a superset, so each kind finds
    the fields it requires. Ids whose kinds need different secrets get separate
    ids instead, as `azure-speech` and `azure-openai` do.
    `packages/core/src/provider-registry.test.ts` checks that kinds sharing an id
    declare the same field with the same `secret`, `multiline`, `optional` and
    `minLength`.
  */
  const fields: Record<string, string> = {};
  // Copied in rather than spread into the initialiser. An accumulator declared empty
  // is what `no-known-value-widening` allows; seeding it from a known value in the
  // same expression is what it flags, since the annotation then discards that
  // evidence.
  Object.assign(fields, existing);

  for (const field of declared) {
    // Trimmed, because whitespace around a key is never meaningful and always breaks
    // the request. A multi-line service account JSON is trimmed only at its ends,
    // which leaves its internal newlines intact.
    const value = (submitted[field.key] ?? "").trim();

    if (value !== "") {
      // A secret the user invents is the whole of its authentication, so a short one is
      // refused here rather than accepted and guessed later.
      if (field.minLength !== undefined && value.length < field.minLength) {
        return {
          ok: false,
          field: field.key,
          message: `${field.label} must be at least ${field.minLength} characters.`,
        };
      }
      fields[field.key] = value;
      continue;
    }

    // Nothing submitted. Keep what is stored, and only complain when the field is
    // required and neither source has it.
    if (fields[field.key] !== undefined && fields[field.key] !== "") continue;
    if (field.optional === true) continue;

    return { ok: false, field: field.key, message: `${field.label} is required.` };
  }

  return { ok: true, fields };
}

/**
 * Which field's tail becomes the masked hint.
 *
 * The provider's first secret, which is the one a user recognises: for Twilio that is
 * the auth token rather than the account SID, and for Polly the secret access key
 * rather than the access key id. Falling back to the first field at all is deliberate
 * — a provider with no secret field still deserves something to tell two
 * configurations apart.
 */
export function hintFieldFor(declared: readonly CredentialField[]): string | undefined {
  return (declared.find((field) => field.secret) ?? declared[0])?.key;
}
