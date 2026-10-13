"use client";

import { useState } from "react";
import { AlertCircleIcon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import {
  Callout,
  Card,
  FileInput,
  Icon,
  Row,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
} from "@voxai/ui";
import { MAX_CONTACT_ROWS, parseContactCsv, type ParsedContactList } from "@voxai/core";

/**
 * Choosing a contact list, and reporting exactly what was in it.
 *
 * ## Why the rejected rows are the main content
 *
 * A contact silently dropped from an upload is a phone call that never happens, and
 * nothing anywhere reports it: the customer uploads 5,000 rows, 4,850 get dialled, and
 * the 150 who were never called are indistinguishable from people who did not answer.
 * So this component treats the rejection report as content rather than as an error
 * state — every bad row appears with its line number and the reason, and the count of
 * accepted rows is stated plainly next to it.
 *
 * The parse itself lives in `@voxai/core` so the API applies the same rules. What
 * happens here is only presentation.
 *
 * ## Why parsing happens in the browser
 *
 * The user needs to see what was wrong before they commit to placing calls, and a
 * round trip per correction is a slow way to fix a spreadsheet. The server parses
 * again on submit — `createCampaign` says why — so this is a preview, not the
 * validation of record.
 */

/** Ceiling on a file we will read into memory in the browser. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** How many rejected rows to list before summarising the rest. */
const MAX_LISTED_PROBLEMS = 12;

export type ContactUploadFieldProps = {
  /**
   * Called whenever the parsed list changes, with `null` when the file was cleared or
   * could not be used at all.
   */
  onContactsChange: (parsed: ParsedContactList | null) => void;
};

export function ContactUploadField({ onContactsChange }: ContactUploadFieldProps) {
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [parsed, setParsed] = useState<ParsedContactList | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);

  async function handleFile(file: File | null): Promise<void> {
    setParsed(null);
    setFileError(null);
    onContactsChange(null);

    if (file === null) {
      setFileName(undefined);
      return;
    }

    setFileName(file.name);

    if (file.size > MAX_FILE_BYTES) {
      setFileError(
        `That file is ${Math.round(file.size / 1_048_576)}MB. The limit is ${MAX_FILE_BYTES / 1_048_576}MB.`,
      );
      return;
    }

    setIsReading(true);
    // `file.text()` rather than a FileReader: it returns a promise and decodes as
    // UTF-8, which is what the parser expects.
    const text = await file.text();
    setIsReading(false);

    const result = parseContactCsv(text);

    if (!result.ok) {
      setFileError(result.error.message);
      return;
    }

    setParsed(result.value);
    // A file whose every row failed is not a usable list, even though it parsed.
    onContactsChange(result.value.contacts.length === 0 ? null : result.value);
  }

  const problems = parsed === null ? [] : [...parsed.rejected, ...parsed.duplicates];
  const listed = problems.slice(0, MAX_LISTED_PROBLEMS);
  const unlisted = problems.length - listed.length;

  return (
    <Stack gap="md">
      <FileInput
        label="Contact list"
        accept=".csv,.tsv,text/csv,text/tab-separated-values"
        fileName={fileName}
        invalid={fileError !== null}
        hint={`A CSV with one column called phone_number, in full international format. Every other column becomes a prompt variable. Up to ${MAX_CONTACT_ROWS.toLocaleString("en-US")} rows.`}
        onFileChange={(file) => void handleFile(file)}
      />

      {isReading ? (
        <Text size="sm" tone="muted" aria-live="polite">
          Reading the file…
        </Text>
      ) : null}

      {fileError === null ? null : (
        <Callout
          tone="danger"
          title="This file cannot be used"
          icon={<Icon icon={AlertCircleIcon} />}
          live
        >
          {fileError}
        </Callout>
      )}

      {parsed === null ? null : (
        <Stack gap="md">
          {/*
            The count first, and stated as people rather than rows. This is the number
            that decides whether the upload was what the user intended.
          */}
          {parsed.contacts.length === 0 ? (
            <Callout
              tone="danger"
              title="No usable contacts in this file"
              icon={<Icon icon={AlertCircleIcon} />}
              live
            >
              Every row was rejected. The reasons are listed below — the commonest is a number
              without a country code.
            </Callout>
          ) : (
            <Callout
              tone={problems.length === 0 ? "success" : "warning"}
              title={
                problems.length === 0
                  ? `${parsed.contacts.length.toLocaleString("en-US")} contacts ready to call`
                  : `${parsed.contacts.length.toLocaleString("en-US")} contacts ready, ${problems.length.toLocaleString("en-US")} not used`
              }
              icon={<Icon icon={problems.length === 0 ? CheckmarkCircle02Icon : AlertCircleIcon} />}
              live
            >
              {problems.length === 0
                ? "Every row in the file will be dialled."
                : "Only the rows listed as ready will be dialled. Fix the file and upload it again to include the rest — rows carrying a reference id will not be called twice."}
            </Callout>
          )}

          {/*
            What became a prompt variable. Someone who wrote `{first_name}` in their
            prompt and uploaded a column called `FirstName` has no other way to catch
            the mismatch before the calls go out.
          */}
          {parsed.variableColumns.length === 0 ? (
            <Text size="sm" tone="muted">
              No extra columns, so the prompt gets no variables from this list.
            </Text>
          ) : (
            <Stack gap="xs">
              <Text size="sm" weight="medium">
                Prompt variables from this file
              </Text>
              <Row gap="xs" align="center">
                {parsed.variableColumns.map((column) => (
                  <Text key={column} size="sm" mono tone="muted">
                    {`{${column}}`}
                  </Text>
                ))}
              </Row>
              <Text size="xs" tone="subtle">
                Use these names in the agent&apos;s prompt exactly as written. A column called
                timezone is also read as the recipient&apos;s zone for the calling window.
              </Text>
            </Stack>
          )}

          {problems.length === 0 ? null : (
            <Card padding="none" elevation="sunken">
              <Table caption="Rows that will not be called, with the reason" captionVisible>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Line</TableHeaderCell>
                    <TableHeaderCell>Value</TableHeaderCell>
                    <TableHeaderCell>Why it was not used</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {listed.map((problem) => (
                    <TableRow key={`${problem.line}-${problem.reason}`}>
                      <TableCell nowrap tabular>
                        {problem.line}
                      </TableCell>
                      <TableCell nowrap>
                        {problem.value === undefined ? (
                          <Text size="sm" tone="subtle">
                            empty
                          </Text>
                        ) : (
                          <Text size="sm" mono>
                            {problem.value}
                          </Text>
                        )}
                      </TableCell>
                      <TableCell>{problem.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {unlisted > 0 ? (
                <Text size="xs" tone="muted" className="px-4 py-3">
                  {/*
                    The remainder is counted rather than listed. A file with 4,000 bad
                    rows has one systematic problem, and 4,000 rows of the same message
                    buries the two rows that are different.
                  */}
                  and {unlisted.toLocaleString("en-US")} more rows with similar problems.
                </Text>
              ) : null}
            </Card>
          )}
        </Stack>
      )}
    </Stack>
  );
}
