"use client";

import { useState } from "react";
import { Button, Field, Form, HelpText, Input, Row, Stack, Textarea, toast } from "@voxai/ui";
import type { CredentialField } from "@voxai/core";
import { saveCredential, type ProviderTarget } from "../app/(dashboard)/settings/providers/actions";

/**
 * The form for one provider's credentials, generated from the registry.
 *
 * ## Why nothing here names a provider
 *
 * Every field comes from `CredentialField[]` in `@voxai/core`. This component does
 * not know that Twilio needs an account SID or that Azure needs an endpoint,
 * and adding a provider must not require editing it. A hand-written form per provider
 * is how a field ends up collectable in the UI and rejected by the server, since the
 * two would be separate descriptions of the same thing.
 *
 * ## Why a secret input starts empty even when one is stored
 *
 * The stored value has never been sent to this browser and never will be. So a secret
 * field is always blank on load, and submitting it blank means "leave the stored key
 * alone" — the merge in `saveCredential` is what makes that true. The alternative,
 * pre-filling a masked placeholder, teaches the user that the value is retrievable and
 * makes an accidental save destructive.
 *
 * The masked hint lives on the card outside this form, next to the provider's status,
 * because it describes what is stored rather than what is being typed.
 */

export type ProviderCredentialFormProps = {
  /** Which provider this form writes to. Validated again on the server. */
  target: ProviderTarget;
  /** The provider's declared fields, straight from the registry. */
  fields: readonly CredentialField[];
  /** Whether a credential is already stored, which changes the copy and the button. */
  isConnected: boolean;
  /** Where a user gets these values, when the provider has a console page. */
  docsUrl?: string;
  /** Called after a successful save, so the card can collapse the form. */
  onSaved?: () => void;
  /** Called when the user abandons the form. */
  onCancel?: () => void;
};

/**
 * Fields whose value is long enough to need a textarea.
 *
 * A Google service account is a few kilobytes of JSON, and typing it into a
 * single-line input means the user can see about forty characters of it at a time.
 * Keyed off the field's own shape rather than a provider name: any field carrying a
 * JSON document gets the bigger control, as does any field the registry marks
 * `multiline`, such as Vonage's PEM private key, whose line breaks a single-line
 * input would strip.
 */
function isMultiline(field: CredentialField): boolean {
  return field.multiline === true || field.key.toLowerCase().includes("json");
}

/**
 * The starting state: every declared field, empty.
 *
 * Built from the registry rather than from what is stored, because what is stored is
 * not knowable here. A field the provider declares always gets an input, so a partial
 * credential can be completed.
 */
function emptyValues(fields: readonly CredentialField[]) {
  // Inferred rather than annotated on the way out. An empty accumulator may carry the
  // dictionary annotation, but repeating it as a return type discards the evidence the
  // compiler already has, which is what `no-known-value-widening` objects to.
  const values: Record<string, string> = {};
  for (const field of fields) {
    values[field.key] = "";
  }
  return values;
}

export function ProviderCredentialForm({
  target,
  fields,
  isConnected,
  docsUrl,
  onSaved,
  onCancel,
}: ProviderCredentialFormProps) {
  const [values, setValues] = useState(() => emptyValues(fields));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Which field the server rejected, so it can be marked without a second render. */
  const [invalidField, setInvalidField] = useState<string | null>(null);

  /**
   * Whether the form has anything worth submitting.
   *
   * On a first connect the required fields must be filled. On a reconnect any single
   * changed field is enough, since the rest merge from what is stored — which is what
   * lets someone rotate only the API key of a provider that also has a region.
   */
  const hasRequiredValues = fields
    .filter((field) => field.optional !== true)
    .every((field) => (values[field.key] ?? "").trim() !== "");
  const hasAnyValue = Object.values(values).some((value) => value.trim() !== "");
  const canSubmit = isConnected ? hasAnyValue : hasRequiredValues;

  async function handleSubmit(): Promise<void> {
    setIsSubmitting(true);
    setError(null);
    setInvalidField(null);

    const result = await saveCredential(target, values);

    if (result.status === "error") {
      setIsSubmitting(false);
      setError(result.message);
      setInvalidField(result.field ?? null);
      return;
    }

    /*
      Cleared on success, for the same reason the fields start empty: there is no
      point holding a secret in component state once it is stored, and leaving it
      there means it survives in memory for as long as the page is open.
    */
    setValues(emptyValues(fields));
    setIsSubmitting(false);
    toast.success(isConnected ? "Credentials updated" : "Provider connected", {
      description: "Test the connection to confirm the key works.",
    });
    onSaved?.();
  }

  return (
    <Form onSubmit={() => void handleSubmit()}>
      <Stack gap="lg">
        {fields.map((field) => {
          const hint = fieldHint(field, isConnected, docsUrl);

          return (
            <Field
              key={field.key}
              label={field.label}
              // Required on the label only for a first connect. On a reconnect an
              // empty field is a valid choice — it means "keep the stored value" — and
              // marking it required would be a lie the form then contradicts.
              required={field.optional !== true && !isConnected}
              {...(hint === undefined ? {} : { hint })}
              {...(invalidField === field.key && error !== null ? { error } : {})}
            >
              {(control) =>
                isMultiline(field) ? (
                  <Textarea
                    {...control}
                    rows={4}
                    value={values[field.key] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                    // Never offer to remember a provider secret. A password manager
                    // prompting to save a Twilio auth token is both wrong and a way
                    // for it to end up somewhere we cannot reason about.
                    autoComplete="off"
                    spellCheck={false}
                  />
                ) : (
                  <Input
                    {...control}
                    // `password` for a secret so it is masked while typing and kept
                    // out of screenshots and screen shares. A non-secret field, like a
                    // region or an account SID, stays visible: masking a value the
                    // user needs to check against a console makes a typo impossible to
                    // spot, which is exactly why the registry marks `publicKey` as not
                    // secret.
                    type={field.secret ? "password" : "text"}
                    value={values[field.key] ?? ""}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                    autoComplete="off"
                    spellCheck={false}
                  />
                )
              }
            </Field>
          );
        })}

        {/*
          A form-level error, for a failure that belongs to no single field: a
          rejected role, or a misconfigured encryption key. A field-level failure is
          rendered on the field itself above, so this does not repeat it.
        */}
        {error !== null && invalidField === null ? (
          <HelpText tone="error" role="alert">
            {error}
          </HelpText>
        ) : null}

        <Row gap="sm" justify="end">
          {onCancel === undefined ? null : (
            <Button type="button" variant="ghost" onClick={onCancel} disabled={isSubmitting}>
              Cancel
            </Button>
          )}
          <Button type="submit" variant="primary" loading={isSubmitting} disabled={!canSubmit}>
            {isConnected ? "Update credentials" : "Connect"}
          </Button>
        </Row>
      </Stack>
    </Form>
  );
}

/**
 * The guidance under one input.
 *
 * The registry's own hint when it has one, since that is where provider-specific
 * advice belongs. Otherwise, on a reconnect, the sentence that makes an empty secret
 * field comprehensible — without it, a blank required-looking box reads as data loss.
 */
function fieldHint(
  field: CredentialField,
  isConnected: boolean,
  docsUrl: string | undefined,
): string | undefined {
  if (field.hint !== undefined) return field.hint;

  if (isConnected && field.secret) {
    return "Leave blank to keep the stored value.";
  }

  if (!isConnected && field.secret && docsUrl !== undefined) {
    return `Find this in the provider's console at ${docsUrl}.`;
  }

  return undefined;
}
