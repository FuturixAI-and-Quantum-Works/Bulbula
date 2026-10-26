"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ParsedContactList } from "@voxai/core";
import { Button, Callout, Field, Fieldset, Form, Input, Row, toast } from "@voxai/ui";
import { createAudience } from "../app/(dashboard)/audiences/actions";
import { ContactUploadField } from "./ContactUploadField";

/**
 * Saving a contact list to call in campaigns later.
 *
 * The same CSV upload a campaign takes, checked the same way, with a name. Every column
 * other than the number travels with each contact and can be used in a campaign's goal as
 * `{column}`.
 */
export function AudienceForm() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [parsed, setParsed] = useState<ParsedContactList | null>(null);
  const [error, setError] = useState<string | null>(null);

  const contactCount = parsed?.contacts.length ?? 0;

  function handleSubmit(): void {
    setError(null);
    if (name.trim() === "") {
      setError("Give the list a name.");
      return;
    }
    if (parsed === null || contactCount === 0) {
      setError("Upload a list with at least one usable row.");
      return;
    }
    startTransition(async () => {
      const result = await createAudience({ name: name.trim(), contacts: parsed.contacts });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast.success(`Saved ${name.trim()}`);
      router.refresh();
      router.push(`/audiences/${result.audienceId}`);
    });
  }

  return (
    <Form onSubmit={handleSubmit}>
      <Field label="List name" hint="How you will pick it when creating a campaign." required>
        {(control) => (
          <Input
            {...control}
            autoFocus
            placeholder="Overdue EMIs, October"
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>

      <Fieldset
        legend="Contacts"
        hint="Every row is checked before anything is saved. Rows that cannot be used are listed with the reason and the line to fix."
      >
        <ContactUploadField onContactsChange={setParsed} />
      </Fieldset>

      {error === null ? null : (
        <Callout tone="danger" title="The list was not saved" live>
          {error}
        </Callout>
      )}

      <Row gap="sm">
        <Button type="submit" variant="primary" loading={isPending}>
          {contactCount === 0 ? "Save list" : `Save ${contactCount} contacts`}
        </Button>
        <Button variant="ghost" onClick={() => router.push("/audiences")}>
          Cancel
        </Button>
      </Row>
    </Form>
  );
}
