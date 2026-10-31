"use client";

import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Callout, Card, Icon, Stack } from "@voxai/ui";
import type { ParsedContactList } from "@voxai/core";
import { useContactFile } from "../lib/use-contact-file";
import { ContactFileDrop } from "./ContactFileDrop";
import { ContactPreview } from "./ContactPreview";
import { ContactProblems } from "./ContactProblems";
import { ContactSplit } from "./ContactSplit";
import { ContactVariables } from "./ContactVariables";

/**
 * Choosing a contact list inside a form, and reporting exactly what was in it before
 * anything is created.
 *
 * The stacked version, for a form that has one column to put it in: the file, how it
 * split, the first rows, the variables, and every reason a row was refused. The new-list
 * page lays the same pieces out in two columns instead, so the pieces are separate
 * components and the file state comes from `useContactFile`.
 */

export type ContactUploadFieldProps = {
  /**
   * Called whenever the parsed list changes, with `null` when the file was cleared or
   * could not be used at all.
   */
  onContactsChange: (parsed: ParsedContactList | null) => void;
};

export function ContactUploadField({ onContactsChange }: ContactUploadFieldProps) {
  const file = useContactFile(onContactsChange);
  const { parsed } = file;

  return (
    <Stack gap="lg">
      <ContactFileDrop file={file} />

      {parsed === null ? null : (
        <Stack gap="lg">
          <Card variant="sunken" padding="md">
            <ContactSplit parsed={parsed} />
          </Card>

          {parsed.contacts.length === 0 ? (
            <Callout
              tone="danger"
              title="No usable contacts in this file"
              icon={<Icon icon={AlertCircleIcon} />}
              live
            >
              Every row was rejected. The reasons are listed below. The commonest is a number
              without a country code.
            </Callout>
          ) : (
            <>
              <ContactPreview parsed={parsed} />
              <ContactVariables columns={parsed.variableColumns} />
            </>
          )}

          <ContactProblems parsed={parsed} />
        </Stack>
      )}
    </Stack>
  );
}
