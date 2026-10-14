"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { findProvider, providerKindSchema, type CredentialField } from "@voxai/core";
import {
  deleteCredential,
  getCredential,
  putCredential,
  recordCredentialVerification,
} from "@voxai/db";
import { verifyCredentials } from "@voxai/providers";
import { canAdminister, requireWorkspace } from "../../../lib/session";

/**
 * Connecting, testing, and disconnecting a provider.
 *
 * ## The one rule this file exists to enforce
 *
 * **A credential travels in one direction only.** It arrives from a form, is
 * validated, is handed to `putCredential`, and is never spoken of again. No function
 * here returns a field value, interpolates one into a message, or puts one in an
 * error. The return types below are the enforcement: each is a small closed union of
 * statuses and human-readable strings, so there is no shape a secret could occupy
 * even by accident.
 *
 * That extends to failures. When a provider rejects a key, the message comes from
 * `providerFetch`, which builds it from a status code and a truncated response body
 * and never from a request header. When our own code rejects a field, the message
 * names the field and stops — `field: "apiKey"`, never the value of `apiKey`.
 *
 * ## Why the form is generated rather than written
 *
 * Every provider's fields come from `credentials: CredentialField[]` in the core
 * registry, and so does the validation here. Adding a provider is a registry edit;
 * this file does not change, and cannot fall out of step with the form because both
 * read the same array. Hand-writing a schema per provider is how a field ends up
 * collectable in the UI and rejected by the server.
 *
 * ## Authorization
 *
 * Every action re-reads the session and re-checks the role. A server action is a
 * public endpoint whichever component calls it, so a hidden button is not a
 * boundary: without the check here, a crafted request would connect a provider on a
 * workspace the caller can only read.
 */

/**
 * What a mutation reports back.
 *
 * `status` rather than a boolean, and a `message` only on failure. A success carrying
 * a message invites putting the saved value in it "for confirmation", which is
 * exactly what must not happen.
 */
export type CredentialActionResult =
  | { readonly status: "saved" }
  | { readonly status: "removed" }
  | {
      readonly status: "error";
      readonly message: string;
      /** Which field failed, by name, so the form can mark it. Never a value. */
      readonly field?: string;
    };

/**
 * What a test reports back.
 *
 * `untestable` is deliberately distinct from `failed`. A provider we cannot probe has
 * not failed anything, and collapsing the two would put a red cross beside a working
 * key — see the note in `@voxai/providers/verify`.
 */
export type TestConnectionResult =
  | { readonly status: "verified" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "untestable"; readonly reason: string };

/**
 * The provider being addressed.
 *
 * Both halves are validated because both arrive from the client. `kind` is an enum
 * from the registry, and the pair is then looked up with `findProvider`, so a
 * mismatched but individually-valid pair — `kind: "llm"` with a telephony id — is
 * rejected rather than silently storing a credential under the wrong kind.
 */
const providerTargetSchema = z.object({
  kind: providerKindSchema,
  provider: z.string().min(1).max(64),
});

/**
 * What a client sends to name a provider.
 *
 * Typed as two plain strings rather than as the registry's narrow union, because that
 * is the truth about a value crossing the network: a server action is a public
 * endpoint, and the union would be a claim about the payload that nothing has checked
 * yet. `providerTargetSchema` is what turns this into a known provider, and
 * `findProvider` is what confirms the pair exists.
 */
export type ProviderTarget = {
  readonly kind: string;
  readonly provider: string;
};

/**
 * The arguments to `putCredential`, as a mutable draft.
 *
 * Named rather than written inline at the call site: an anonymous annotation on a
 * binding discards the type evidence the compiler already has, which
 * `anti-slop/no-known-value-widening` exists to catch. Derived from the function's own
 * parameter so it cannot drift from what `putCredential` accepts.
 */
type CredentialWrite = {
  -readonly [Key in keyof Parameters<typeof putCredential>[0]]: Parameters<
    typeof putCredential
  >[0][Key];
};

/**
 * The submitted field values.
 *
 * A record of strings, and nothing more specific, because the keys are the registry's
 * and vary per provider. Per-field validation happens against `CredentialField`
 * below, which is the only source that knows which keys are expected and which are
 * optional.
 *
 * The length cap is not cosmetic. A Google service account JSON is a few kilobytes,
 * so the ceiling has to clear that, while an unbounded value would let a paste turn
 * into a multi-megabyte encryption and a database row to match.
 */
const MAX_FIELD_LENGTH = 8_192;

const credentialValuesSchema = z.record(z.string(), z.string().max(MAX_FIELD_LENGTH));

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
function collectFields(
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
function hintFieldFor(declared: readonly CredentialField[]): string | undefined {
  return (declared.find((field) => field.secret) ?? declared[0])?.key;
}

/**
 * Resolves the provider and confirms the caller may administer this workspace.
 *
 * Shared by all three actions so the order is identical every time: authenticate,
 * authorize, then validate the target. Doing it in that order means an unauthorized
 * caller learns nothing about which provider ids are real.
 */
async function authorizeProviderChange(input: ProviderTarget) {
  const target = providerTargetSchema.safeParse(input);

  const { workspace } = await requireWorkspace("/connections");

  if (!canAdminister(workspace.role)) {
    return {
      ok: false as const,
      message: "Only an owner or admin can change provider credentials.",
    };
  }

  if (!target.success) {
    return { ok: false as const, message: "That provider is not one VoxAI recognises." };
  }

  const provider = findProvider(target.data.kind, target.data.provider);
  if (provider === undefined) {
    return { ok: false as const, message: "That provider is not one VoxAI recognises." };
  }

  return {
    ok: true as const,
    workspaceId: workspace.id,
    kind: target.data.kind,
    provider,
  };
}

/**
 * Stores a provider's credentials, merging over whatever was there.
 *
 * `values` is typed as a record rather than as a `FormData`, so the client component
 * controls the shape and this function does not have to guess which keys are files.
 *
 * A stored credential is read here, and that deserves saying plainly: it is the only
 * way a blank secret field can mean "keep the existing key" rather than "erase it",
 * and the only way connecting Gemini can avoid destroying the Google Speech service
 * account that shares its row. The decrypted fields stay in this function, go into
 * `putCredential`, and appear in no return value, message, or log on any branch.
 */
export async function saveCredential(
  target: ProviderTarget,
  values: Record<string, string>,
): Promise<CredentialActionResult> {
  const authorized = await authorizeProviderChange(target);
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  if (!authorized.provider.runnable) {
    return {
      status: "error",
      message: `VoxAI cannot run calls on ${authorized.provider.name} yet, so it cannot be connected.`,
    };
  }

  const parsedValues = credentialValuesSchema.safeParse(values);
  if (!parsedValues.success) {
    return {
      status: "error",
      message: `Each value must be text of at most ${MAX_FIELD_LENGTH} characters.`,
    };
  }

  /*
    Whatever this provider already has, if anything.

    A missing row is the ordinary first-connect case, and an undecryptable one means
    the master key changed — in both cases the merge starts from nothing and the
    submitted values have to stand on their own, which the required-field check below
    then enforces. Distinguishing the two here would only produce a worse error than
    the one a save with missing fields already gives.
  */
  const existing = await getCredential({
    workspaceId: authorized.workspaceId,
    provider: authorized.provider.id,
  });

  const collected = collectFields(
    authorized.provider.credentials,
    parsedValues.data,
    existing.ok ? existing.value : {},
  );
  if (!collected.ok) {
    return {
      status: "error",
      // The field's label, never its value.
      message: collected.message,
      field: collected.field,
    };
  }

  /*
    A mutable draft so `hintField` can be left genuinely absent rather than set to
    `undefined`. Under `exactOptionalPropertyTypes` those are different types, and the
    conditional-spread trick that papers over the difference is banned for good
    reason: it hides an omission behind an empty object.
  */
  const write: CredentialWrite = {
    workspaceId: authorized.workspaceId,
    provider: authorized.provider.id,
    kind: authorized.kind,
    fields: collected.fields,
  };

  const hintField = hintFieldFor(authorized.provider.credentials);
  if (hintField !== undefined) {
    write.hintField = hintField;
  }

  const stored = await putCredential(write);

  if (!stored.ok) {
    // `putCredential`'s errors are about the environment — a missing or malformed
    // master key — and its messages are written for an operator. Safe to surface:
    // they describe the key's length and name, never its value.
    return { status: "error", message: stored.error.message };
  }

  revalidatePath("/connections");
  return { status: "saved" };
}

/**
 * Tests a stored credential against the provider.
 *
 * This is the one place a plaintext credential is read back out of the database, and
 * it stays inside this function: decrypted, handed to the probe, and left to go out
 * of scope. It is never returned, logged, or attached to the result.
 *
 * The outcome is recorded before returning, so the badge on a reload agrees with the
 * toast the user just saw. A failure clears `verifiedAt` rather than leaving a stale
 * tick beside a fresh error.
 */
export async function testCredential(target: ProviderTarget): Promise<TestConnectionResult> {
  const authorized = await authorizeProviderChange(target);
  if (!authorized.ok) {
    return { status: "failed", message: authorized.message };
  }

  const credentials = await getCredential({
    workspaceId: authorized.workspaceId,
    provider: authorized.provider.id,
  });

  if (!credentials.ok) {
    // Either not connected or undecryptable. Both messages are written for the user
    // and neither contains any part of a secret.
    return { status: "failed", message: credentials.error.message };
  }

  const outcome = await verifyCredentials({
    providerId: authorized.provider.id,
    kind: authorized.kind,
    credentials: credentials.value,
  });

  if (!outcome.ok) {
    await recordCredentialVerification({
      workspaceId: authorized.workspaceId,
      provider: authorized.provider.id,
      succeeded: false,
      message: outcome.error.message,
    });
    revalidatePath("/connections");
    return { status: "failed", message: outcome.error.message };
  }

  if (outcome.value.status === "unsupported") {
    /*
      Not recorded either way.

      A provider we cannot probe has neither passed nor failed, and writing to
      `verifiedAt` or `lastErrorMessage` here would make the page assert something
      nobody checked. The row keeps whatever it already knew.
    */
    return { status: "untestable", reason: outcome.value.reason };
  }

  await recordCredentialVerification({
    workspaceId: authorized.workspaceId,
    provider: authorized.provider.id,
    succeeded: true,
  });

  revalidatePath("/connections");
  return { status: "verified" };
}

/**
 * Disconnects a provider, deleting the stored secret.
 *
 * A hard delete, for the reason `deleteCredential` gives: a disconnected provider's
 * encrypted key is a liability rather than a record worth keeping.
 *
 * Agents referencing the provider are deliberately not touched. Their config names a
 * provider id, and a call against a disconnected one already fails with
 * `credential_missing`, which tells the user to reconnect. Silently rewriting an
 * agent's transcriber because someone rotated a key is a much larger surprise than
 * a call that reports a missing credential.
 */
export async function removeCredential(target: ProviderTarget): Promise<CredentialActionResult> {
  const authorized = await authorizeProviderChange(target);
  if (!authorized.ok) {
    return { status: "error", message: authorized.message };
  }

  const deleted = await deleteCredential({
    workspaceId: authorized.workspaceId,
    provider: authorized.provider.id,
  });

  if (!deleted) {
    return { status: "error", message: `${authorized.provider.name} was not connected.` };
  }

  revalidatePath("/connections");
  return { status: "removed" };
}
