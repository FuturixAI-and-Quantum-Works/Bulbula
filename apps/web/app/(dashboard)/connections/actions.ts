"use server";

import { z } from "zod";
import { findProvider, providerKindSchema } from "@voxai/core";
import {
  deleteCredential,
  getCredential,
  putCredential,
  recordCredentialVerification,
} from "@voxai/db";
import { verifyCredentials } from "@voxai/providers";
import { cookies } from "next/headers";
import { runAction } from "../../../lib/action";
import type { ActionResult } from "../../../lib/action-result";
import { collectFields, hintFieldFor } from "../../../lib/credential-fields";
import {
  GOOGLE_CALENDAR_OUTCOME_COOKIE,
  GOOGLE_CALENDAR_OUTCOME_PATH,
} from "../../../lib/google-calendar-sign-in";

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
 * Every action runs in `runAction`, which re-reads the session and re-checks the role. A
 * server action is a public endpoint whichever component calls it, so a hidden button is
 * not a boundary: without the check here, a crafted request would connect a provider on
 * a workspace the caller can only read.
 */

/**
 * What a mutation reports back.
 *
 * `status` rather than a boolean, and a `message` only on failure. A success carrying
 * a message invites putting the saved value in it "for confirmation", which is
 * exactly what must not happen. An error's `field` names which field failed, so the
 * form can mark it. Never a value.
 */
export type CredentialActionResult = ActionResult<
  { readonly status: "saved" } | { readonly status: "removed" }
>;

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

const adminOnlyMessage = "Only an owner or admin can change provider credentials.";

/**
 * Forgets how the last Google sign-in ended, once Connections has told the person, so a
 * reload does not tell them again. No session check: it deletes a cookie in the caller's
 * own browser and reads nothing, so it touches no credential.
 */
export async function clearGoogleCalendarOutcome(): Promise<void> {
  (await cookies()).delete({
    name: GOOGLE_CALENDAR_OUTCOME_COOKIE,
    path: GOOGLE_CALENDAR_OUTCOME_PATH,
  });
}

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
 * in `collectFields`, which is the only source that knows which keys are expected and
 * which are optional.
 *
 * The length cap is not cosmetic. A Google service account JSON is a few kilobytes,
 * so the ceiling has to clear that, while an unbounded value would let a paste turn
 * into a multi-megabyte encryption and a database row to match.
 */
const MAX_FIELD_LENGTH = 8_192;

const credentialValuesSchema = z.record(z.string(), z.string().max(MAX_FIELD_LENGTH));

/**
 * Resolves the provider a request names.
 *
 * Called inside `runAction`, after the role check, so the order is identical every time:
 * authenticate, authorize, then validate the target. Doing it in that order means an
 * unauthorized caller learns nothing about which provider ids are real.
 */
function resolveTarget(input: ProviderTarget) {
  const target = providerTargetSchema.safeParse(input);
  if (!target.success) {
    return { ok: false as const, message: "That provider is not one Bulbula recognises." };
  }

  const provider = findProvider(target.data.kind, target.data.provider);
  if (provider === undefined) {
    return { ok: false as const, message: "That provider is not one Bulbula recognises." };
  }

  return { ok: true as const, kind: target.data.kind, provider };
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
  return runAction(
    {
      role: "admin",
      returnTo: "/connections",
      denied: { status: "error", message: adminOnlyMessage },
    },
    async (context): Promise<CredentialActionResult> => {
      const resolved = resolveTarget(target);
      if (!resolved.ok) {
        return { status: "error", message: resolved.message };
      }
      const workspaceId = context.workspace.id;

      if (!resolved.provider.runnable) {
        return {
          status: "error",
          message: `Bulbula cannot run calls on ${resolved.provider.name} yet, so it cannot be connected.`,
        };
      }
      // Its credential is written by the sign-in alone; a typed one would be a token
      // nobody issued.
      if (resolved.provider.signIn !== undefined) {
        return {
          status: "error",
          message: `${resolved.provider.name} is connected by signing in, not with a key.`,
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
        submitted values have to stand on their own, which the required-field check
        then enforces. Distinguishing the two here would only produce a worse error than
        the one a save with missing fields already gives.
      */
      const existing = await getCredential({ workspaceId, provider: resolved.provider.id });

      const collected = collectFields(
        resolved.provider.credentials,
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
        workspaceId,
        provider: resolved.provider.id,
        kind: resolved.kind,
        fields: collected.fields,
      };

      const hintField = hintFieldFor(resolved.provider.credentials);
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

      context.revalidate("/connections");
      return { status: "saved" };
    },
  );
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
  return runAction(
    {
      role: "admin",
      returnTo: "/connections",
      denied: { status: "failed", message: adminOnlyMessage },
    },
    async (context): Promise<TestConnectionResult> => {
      const resolved = resolveTarget(target);
      if (!resolved.ok) {
        return { status: "failed", message: resolved.message };
      }
      const workspaceId = context.workspace.id;

      const credentials = await getCredential({ workspaceId, provider: resolved.provider.id });

      if (!credentials.ok) {
        // Either not connected or undecryptable. Both messages are written for the user
        // and neither contains any part of a secret.
        return { status: "failed", message: credentials.error.message };
      }

      const outcome = await verifyCredentials({
        providerId: resolved.provider.id,
        kind: resolved.kind,
        credentials: credentials.value,
      });

      if (!outcome.ok) {
        await recordCredentialVerification({
          workspaceId,
          provider: resolved.provider.id,
          succeeded: false,
          message: outcome.error.message,
        });
        context.revalidate("/connections");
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
        workspaceId,
        provider: resolved.provider.id,
        succeeded: true,
      });

      context.revalidate("/connections");
      return { status: "verified" };
    },
  );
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
  return runAction(
    {
      role: "admin",
      returnTo: "/connections",
      denied: { status: "error", message: adminOnlyMessage },
    },
    async (context): Promise<CredentialActionResult> => {
      const resolved = resolveTarget(target);
      if (!resolved.ok) {
        return { status: "error", message: resolved.message };
      }

      const deleted = await deleteCredential({
        workspaceId: context.workspace.id,
        provider: resolved.provider.id,
      });

      if (!deleted) {
        return { status: "error", message: `${resolved.provider.name} was not connected.` };
      }

      context.revalidate("/connections");
      return { status: "removed" };
    },
  );
}
