"use client";

import { useMemo, useState } from "react";
import { AlertCircleIcon, Download04Icon } from "@hugeicons/core-free-icons";
import {
  Callout,
  Card,
  FileInput,
  Icon,
  Row,
  Stack,
  StatTile,
  Status,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
} from "@voxai/ui";
import {
  CONTACT_CSV_TEMPLATE,
  MAX_CONTACT_ROWS,
  groupContactProblems,
  parseContactCsv,
  type ParsedContactList,
  type RejectedContactRow,
} from "@voxai/core";
import { formatPhoneNumber } from "../lib/format";

/**
 * Choosing a contact list, and reporting exactly what was in it before anything is
 * created.
 *
 * ## Why the rejected rows are the main content
 *
 * A contact silently dropped from an upload is a phone call that never happens, and
 * nothing anywhere reports it: the customer uploads 5,000 rows, 4,850 get dialled, and
 * the 150 who were never called are indistinguishable from people who did not answer.
 * So this component treats the rejection report as content rather than as an error
 * state. Three counts say how the file split (ready, duplicate, rejected), the first
 * rows show what the parser actually read, and every reason a row was refused appears
 * once with how many rows it covers and the lines to look at.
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

/** How many contacts the preview table shows. */
const PREVIEW_ROWS = 5;

/** How many variable columns fit beside the number before the table scrolls. */
const PREVIEW_COLUMNS = 3;

/** How many distinct reasons to list before summarising the rest. */
const MAX_LISTED_REASONS = 8;

const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(CONTACT_CSV_TEMPLATE)}`;

export type ContactUploadFieldProps = {
  /**
   * Called whenever the parsed list changes, with `null` when the file was cleared or
   * could not be used at all.
   */
  onContactsChange: (parsed: ParsedContactList | null) => void;
};

/**
 * One duplicate's reason without the reference id in it, so a hundred rows repeating a
 * hundred different references read as one reason and not a hundred.
 */
function genericDuplicateReason(row: RejectedContactRow): RejectedContactRow {
  return row.reason.startsWith("Repeats reference")
    ? { ...row, reason: "Repeats a reference id from an earlier row." }
    : row;
}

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

  const reasons = useMemo(() => {
    if (parsed === null) return [];
    return [
      ...groupContactProblems(parsed.rejected).map((group) => ({
        ...group,
        kind: "rejected" as const,
      })),
      ...groupContactProblems(parsed.duplicates.map(genericDuplicateReason)).map((group) => ({
        ...group,
        kind: "duplicate" as const,
      })),
    ];
  }, [parsed]);

  const listed = reasons.slice(0, MAX_LISTED_REASONS);
  const unlisted = reasons.length - listed.length;

  const previewColumns = parsed?.variableColumns.slice(0, PREVIEW_COLUMNS) ?? [];
  const hiddenColumns = (parsed?.variableColumns.length ?? 0) - previewColumns.length;
  const previewRows = parsed?.contacts.slice(0, PREVIEW_ROWS) ?? [];

  return (
    <Stack gap="md">
      <FileInput
        label="Contact list"
        accept=".csv,.tsv,text/csv,text/tab-separated-values"
        fileName={fileName}
        invalid={fileError !== null}
        hint={`A CSV with a phone_number column in full international format, such as +14155550142. Every other column becomes a prompt variable. Up to ${MAX_CONTACT_ROWS.toLocaleString("en-US")} rows.`}
        onFileChange={(file) => void handleFile(file)}
      />

      <Row gap="xs" align="center">
        <Icon icon={Download04Icon} size="sm" />
        <Text size="sm" tone="muted">
          Not sure of the format?{" "}
          <TextLink
            href={TEMPLATE_HREF}
            download="voxai-contacts-template.csv"
            tone="accent"
            variant="inline"
          >
            Download a template
          </TextLink>
          .
        </Text>
      </Row>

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
            The split first, and stated as people rather than rows. These three numbers
            add up to every non-blank row in the file, which is what lets the user trust
            that nothing went missing.
          */}
          <Card variant="sunken" padding="md">
            <Row gap="lg" align="stretch" className="grid grid-cols-1 sm:grid-cols-3">
              <StatTile
                label="Ready to call"
                value={parsed.contacts.length.toLocaleString("en-US")}
                detail="Accepted, in the order of the file"
              />
              <StatTile
                label="Duplicates"
                value={parsed.duplicates.length.toLocaleString("en-US")}
                detail="Repeats of an earlier row, called once"
              />
              <StatTile
                label="Rejected"
                value={parsed.rejected.length.toLocaleString("en-US")}
                detail="Not called until the file is fixed"
              />
            </Row>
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
            <Stack gap="xs">
              <Text size="sm" weight="medium">
                {`First ${previewRows.length} of ${parsed.contacts.length.toLocaleString("en-US")} contacts that will be called`}
              </Text>
              <Card padding="none">
                <Table
                  caption={`First ${previewRows.length} of ${parsed.contacts.length.toLocaleString("en-US")} contacts that will be called`}
                  density="compact"
                >
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>phone_number</TableHeaderCell>
                      {previewColumns.map((column) => (
                        <TableHeaderCell key={column}>{column}</TableHeaderCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {previewRows.map((contact, index) => (
                      <TableRow key={`${contact.toNumber}-${index}`}>
                        <TableCell nowrap>
                          <Text as="span" size="sm" mono>
                            {formatPhoneNumber(contact.toNumber) ?? contact.toNumber}
                          </Text>
                        </TableCell>
                        {previewColumns.map((column) => (
                          <TableCell key={column} nowrap>
                            {contact.variables[column] ?? (
                              <Text as="span" size="sm" tone="subtle">
                                —
                              </Text>
                            )}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </Stack>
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
              <Row gap="sm" align="center">
                {parsed.variableColumns.map((column) => (
                  <Text key={column} as="span" size="sm" mono tone="muted">
                    {`{${column}}`}
                  </Text>
                ))}
              </Row>
              {hiddenColumns > 0 ? (
                <Text size="xs" tone="subtle">
                  The preview shows the first {PREVIEW_COLUMNS} columns.
                </Text>
              ) : null}
              <Text size="xs" tone="subtle">
                Use these names in the agent&apos;s prompt exactly as written. A column called
                timezone is also read as the recipient&apos;s zone for the calling window.
              </Text>
            </Stack>
          )}

          {reasons.length === 0 ? null : (
            <Stack gap="xs">
              <Text size="sm" weight="medium">
                Rows that will not be called, grouped by reason
              </Text>
              <Card padding="none">
                <Table caption="Rows that will not be called, grouped by reason" density="compact">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Why</TableHeaderCell>
                      <TableHeaderCell align="end">Rows</TableHeaderCell>
                      <TableHeaderCell>Lines</TableHeaderCell>
                      <TableHeaderCell>Example</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {listed.map((group) => (
                      <TableRow key={`${group.kind}-${group.reason}`}>
                        <TableCell>
                          <Stack gap="xs">
                            <Status
                              tone={group.kind === "rejected" ? "danger" : "warning"}
                              size="sm"
                            >
                              {group.kind === "rejected" ? "Rejected" : "Duplicate"}
                            </Status>
                            <Text size="sm" tone="muted">
                              {group.reason}
                            </Text>
                          </Stack>
                        </TableCell>
                        <TableCell align="end" tabular>
                          {group.count.toLocaleString("en-US")}
                        </TableCell>
                        <TableCell nowrap>
                          <Text as="span" size="sm" mono tone="muted">
                            {group.lines.join(", ")}
                            {group.count > group.lines.length ? ", …" : ""}
                          </Text>
                        </TableCell>
                        <TableCell nowrap>
                          {group.example === undefined ? (
                            <Text as="span" size="sm" tone="subtle">
                              empty
                            </Text>
                          ) : (
                            <Text as="span" size="sm" mono>
                              {group.example}
                            </Text>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {unlisted > 0 ? (
                  <Text size="xs" tone="muted" className="px-4 py-3">
                    And {unlisted.toLocaleString("en-US")} more{" "}
                    {unlisted === 1 ? "reason" : "reasons"}. Fix these and upload again; rows
                    carrying a reference id are not called twice.
                  </Text>
                ) : null}
              </Card>
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
}
