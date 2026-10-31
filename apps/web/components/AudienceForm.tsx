"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ParsedContactList } from "@voxai/core";
import {
  Box,
  Button,
  Callout,
  Card,
  Field,
  Form,
  Heading,
  HelpText,
  Input,
  Stack,
  toast,
} from "@voxai/ui";
import { createAudience } from "../app/(dashboard)/audiences/actions";
import { formatCount } from "../lib/format";
import { useContactFile } from "../lib/use-contact-file";
import { ContactFileDrop } from "./ContactFileDrop";
import { ContactPreview } from "./ContactPreview";
import { ContactProblems } from "./ContactProblems";
import { ContactSplit } from "./ContactSplit";
import { ContactVariables } from "./ContactVariables";

/**
 * Saving a contact list to call in campaigns later.
 *
 * The same CSV upload a campaign takes, checked the same way, with a name. Every column
 * other than the number travels with each contact and can be used in a campaign's goal as
 * `{column}`.
 *
 * ## Two columns
 *
 * The file and what was read from it are on the left, in the order someone checks them:
 * the file, the columns, the rows that will not be called. How the file split, the
 * variables it gives a prompt and the button to save it ride on the right, so the
 * consequence of the upload is in view whichever part of it is being read.
 */
export function AudienceForm() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [usable, setUsable] = useState<ParsedContactList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useContactFile(setUsable);
  const { parsed } = file;

  const contactCount = usable?.contacts.length ?? 0;
  const leftOut = parsed === null ? 0 : parsed.duplicates.length + parsed.rejected.length;

  function handleSubmit(): void {
    setError(null);
    if (name.trim() === "") {
      setError("Give the list a name.");
      return;
    }
    if (usable === null || contactCount === 0) {
      setError("Upload a list with at least one usable row.");
      return;
    }
    startTransition(async () => {
      const result = await createAudience({ name: name.trim(), contacts: usable.contacts });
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
    <Form onSubmit={handleSubmit} aria-label="New contact list">
      <Box className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <Stack gap="xl" className="min-w-0 lg:col-span-2">
          <Card padding="lg" as="section" aria-labelledby="audience-file">
            <Stack gap="lg">
              <Heading level={2} size="lg" id="audience-file">
                Name and file
              </Heading>
              <Field
                label="List name"
                hint="How you will pick it when creating a campaign."
                required
              >
                {(control) => (
                  <Input
                    {...control}
                    autoFocus
                    placeholder="Overdue EMIs, October"
                    maxLength={120}
                    wrapperClassName="max-w-sm"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                )}
              </Field>
              <ContactFileDrop file={file} />
            </Stack>
          </Card>

          {parsed === null || parsed.contacts.length === 0 ? null : (
            <ContactPreview parsed={parsed} />
          )}
          {parsed === null ? null : <ContactProblems parsed={parsed} />}
        </Stack>

        <Stack
          as="aside"
          gap="lg"
          aria-label="Summary"
          className="min-w-0 lg:sticky lg:top-6"
        >
          {parsed === null ? null : (
            <>
              <Card padding="lg" as="section" aria-labelledby="audience-split">
                <Stack gap="lg">
                  <Heading level={2} size="lg" id="audience-split">
                    How the file split
                  </Heading>
                  <ContactSplit parsed={parsed} />
                </Stack>
              </Card>

              <Card padding="lg" as="section" aria-labelledby="audience-variables">
                <Stack gap="lg">
                  <Heading level={2} size="lg" id="audience-variables">
                    Variables for the prompt
                  </Heading>
                  <ContactVariables columns={parsed.variableColumns} />
                </Stack>
              </Card>
            </>
          )}

          <Card padding="lg">
            <Stack gap="md">
              {error === null ? null : (
                <Callout tone="danger" title="The list was not saved" live>
                  {error}
                </Callout>
              )}
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={isPending}
                aria-describedby="audience-save-why"
              >
                {contactCount === 0
                  ? "Save list"
                  : `Save ${formatCount(contactCount)} ${contactCount === 1 ? "contact" : "contacts"}`}
              </Button>
              <HelpText id="audience-save-why">
                {leftOut > 0
                  ? `${formatCount(leftOut)} ${leftOut === 1 ? "row has" : "rows have"} a problem and ${leftOut === 1 ? "is" : "are"} left out. Saving a list dials nobody.`
                  : "Saving a list dials nobody."}
              </HelpText>
              <Button variant="ghost" onClick={() => router.push("/audiences")}>
                Cancel
              </Button>
            </Stack>
          </Card>
        </Stack>
      </Box>
    </Form>
  );
}
