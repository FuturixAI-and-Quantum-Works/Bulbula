import { e164Schema } from "./call";
import { campaignContactInputSchema, type CampaignContactInput } from "./campaign";

/**
 * Parsing an uploaded contact list.
 *
 * ## Why every rejected row is reported individually
 *
 * A contact silently dropped from an upload is a phone call that never happens, and
 * nothing anywhere reports it. The customer uploads 5,000 rows, the campaign dials
 * 4,850, and the 150 people who were never called are indistinguishable from people
 * who did not answer. That is the failure this module is built to prevent: it
 * returns every bad row with its line number and the reason, so an upload is either
 * understood or refused, never quietly partial.
 *
 * The consequence for the caller is that `rejected` is not a warning to log. It is
 * content for the screen.
 *
 * ## Why this lives in `@voxai/core` rather than in the dashboard
 *
 * The same list can arrive through the dashboard's upload form or through the REST
 * API, and both have to accept and reject exactly the same rows. A parser in the web
 * app would mean an API that accepts a list the UI rejects, or worse the reverse.
 *
 * ## Why the CSV reader is hand-written
 *
 * The dialect that matters here is narrow — commas, optional double quotes, doubled
 * quotes as an escape, CRLF or LF — and a dependency would bring a configurable
 * parser whose defaults are its own opinion about the shape below. What is
 * deliberately *not* supported is a separator other than a comma or a tab, because
 * guessing the separator is how a semicolon-delimited European export becomes one
 * column of garbage that then fails 5,000 phone-number checks with an unhelpful
 * message.
 */

/** Ceiling on an upload, matching `createCampaignSchema.contacts`. */
export const MAX_CONTACT_ROWS = 150_000;

/**
 * Header names accepted for the phone number, lowercased.
 *
 * Several spellings because this is a header a person typed, or a CRM exported. The
 * alternative is rejecting a file whose only problem is that the column is called
 * "Phone" rather than "phone_number", which reads as the product being broken.
 */
const NUMBER_HEADERS = [
  "tonumber",
  "to_number",
  "to",
  "phone",
  "phonenumber",
  "phone_number",
  "number",
  "mobile",
  "msisdn",
  "cell",
] as const;

/**
 * Header names accepted for the caller's own row identifier.
 *
 * A `referenceId` is what makes re-uploading a corrected list safe: the unique index
 * on `(campaign_id, reference_id)` turns a second upload into a no-op for rows that
 * were already loaded, rather than calling those people twice.
 */
const REFERENCE_HEADERS = ["referenceid", "reference_id", "reference", "id", "externalid"] as const;

/**
 * A file a person can start from.
 *
 * Lives beside the parser so the two cannot drift: a test parses this text, and a
 * header the parser stops recognising fails that test rather than handing every new
 * user a template their own upload rejects. The timezone column is included because
 * the calling window is read in each contact's zone, and a user who never learns the
 * column exists gets one fallback zone for the whole list.
 */
export const CONTACT_CSV_TEMPLATE = [
  "phone_number,name,timezone,reference_id",
  "+14155550142,Dana Okafor,America/Los_Angeles,crm-1001",
  "+919845012345,Priya Nair,Asia/Kolkata,crm-1002",
  "",
].join("\n");

/** Rows that share one reason, for a report that stays short on a long bad file. */
export type ContactProblemGroup = {
  readonly reason: string;
  readonly count: number;
  /** The first few lines, in file order, so the user can open the spreadsheet to one. */
  readonly lines: readonly number[];
  /** The first offending cell, as an example of what the reason means. */
  readonly example?: string;
};

/**
 * Collapses per-row problems into one entry per reason.
 *
 * A file with 4,000 numbers missing a country code has one problem, and 4,000 rows of
 * the same sentence hides the two rows that are different. The groups keep first-seen
 * order so the report reads the same on every render.
 */
export function groupContactProblems(
  problems: readonly RejectedContactRow[],
  linesPerGroup = 5,
): readonly ContactProblemGroup[] {
  const groups = new Map<string, { count: number; lines: number[]; example: string | undefined }>();

  for (const problem of problems) {
    const group = groups.get(problem.reason) ?? {
      count: 0,
      lines: [],
      example: problem.value,
    };
    group.count += 1;
    if (group.lines.length < linesPerGroup) group.lines.push(problem.line);
    groups.set(problem.reason, group);
  }

  return [...groups.entries()].map(([reason, group]) => {
    const entry: ContactProblemGroup = { reason, count: group.count, lines: group.lines };
    return group.example === undefined ? entry : { ...entry, example: group.example };
  });
}

/** One row that could not be used, and why. */
export type RejectedContactRow = {
  /**
   * The line number in the uploaded file, counting the header as line 1.
   *
   * The file's own numbering rather than a zero-based row index, so "line 412" is
   * the line the customer can open their spreadsheet to. An index they have to
   * translate is a worse version of no information.
   */
  readonly line: number;
  /** Written for the person who made the file, naming the value that failed. */
  readonly reason: string;
  /**
   * The offending cell, truncated. Echoed so the user can find it, and truncated
   * because a malformed file can put an entire paragraph in one cell.
   */
  readonly value?: string;
};

export type ParsedContactList = {
  /** Rows that validated, ready for `createCampaignSchema`. */
  readonly contacts: readonly CampaignContactInput[];
  /** Every row that did not, with its line number and reason. */
  readonly rejected: readonly RejectedContactRow[];
  /**
   * Column headers other than the number and the reference, in file order.
   *
   * Surfaced so the upload step can show what became a prompt variable. A user who
   * expects `{first_name}` in their prompt and uploaded a column called `FirstName`
   * has no other way to discover the mismatch before the calls go out.
   */
  readonly variableColumns: readonly string[];
  /**
   * Rows dropped as exact duplicates of an earlier row, by `referenceId` or by
   * number. Counted separately from `rejected` because a duplicate is not a
   * malformed row: the customer's list simply contained the same person twice, and
   * calling them once is the correct outcome rather than an error to fix.
   */
  readonly duplicates: readonly RejectedContactRow[];
};

/** A whole-file failure, where no row-level report is possible. */
export type ContactListError = {
  readonly kind: "empty" | "no_number_column" | "too_many_rows";
  readonly message: string;
};

export type ContactListResult =
  | { readonly ok: true; readonly value: ParsedContactList }
  | { readonly ok: false; readonly error: ContactListError };

/** Caps an echoed cell so one malformed row cannot fill the screen. */
function truncateCell(value: string): string {
  return value.length <= 60 ? value : `${value.slice(0, 57)}…`;
}

/**
 * Splits CSV text into rows of cells.
 *
 * Quote-aware, which is the part a `split(",")` gets wrong: a contact named
 * `"Okafor, Dana"` is one cell, and treating it as two shifts every later column in
 * that row by one — silently turning the phone column into a name and failing the
 * row for a reason that has nothing to do with what is wrong.
 *
 * A newline *inside* quotes is data rather than a row break, for the same reason.
 */
function splitRows(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        // A doubled quote is an escaped quote; a lone one ends the quoted run.
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === separator) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n") {
      // CR consumed here rather than by a pre-pass replace, so a CR inside a quoted
      // cell survives as data.
      if (cell.endsWith("\r")) cell = cell.slice(0, -1);
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += char;
  }

  // The last row, when the file does not end in a newline. Guarded so a trailing
  // newline does not produce a phantom empty row that then reports as invalid.
  if (cell !== "" || row.length > 0) {
    if (cell.endsWith("\r")) cell = cell.slice(0, -1);
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

/**
 * Whether the file is tab-separated rather than comma-separated.
 *
 * Decided from the header line alone, and only between these two: both are what a
 * spreadsheet exports and both are unambiguous. Anything else is refused later by
 * the missing-number-column check, with a message naming the columns that were
 * found — which is far more useful than a guessed separator producing 5,000 invalid
 * numbers.
 */
function detectSeparator(text: string): string {
  const firstLine = text.slice(0, text.indexOf("\n") === -1 ? undefined : text.indexOf("\n"));
  const commas = firstLine.split(",").length - 1;
  const tabs = firstLine.split("\t").length - 1;
  return tabs > commas ? "\t" : ",";
}

/** Normalises a header for matching: lowercased, with spaces and punctuation gone. */
function normaliseHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

/**
 * Parses an uploaded contact list.
 *
 * Every row is validated and every failure is reported. The result is never
 * partially silent: `contacts.length + rejected.length + duplicates.length` accounts
 * for every non-blank data row in the file.
 */
export function parseContactCsv(text: string): ContactListResult {
  // A UTF-8 BOM is what Excel writes, and it would otherwise become part of the
  // first header name — so a file whose first column is `phone` would report as
  // having no phone column, which is the least diagnosable version of this failure.
  const source = text.replace(/^﻿/, "");

  if (source.trim() === "") {
    return {
      ok: false,
      error: { kind: "empty", message: "This file is empty." },
    };
  }

  const rows = splitRows(source, detectSeparator(source));
  const headerRow = rows[0];

  if (headerRow === undefined) {
    return {
      ok: false,
      error: { kind: "empty", message: "This file is empty." },
    };
  }

  const headers = headerRow.map((header) => header.trim());
  const normalised = headers.map(normaliseHeader);

  const numberIndex = normalised.findIndex((header) =>
    NUMBER_HEADERS.some((candidate) => normaliseHeader(candidate) === header),
  );

  if (numberIndex === -1) {
    const found = headers.filter((header) => header !== "");
    return {
      ok: false,
      error: {
        kind: "no_number_column",
        // Naming the columns that *were* found is the difference between a message
        // the user can act on and one that just says no. The commonest cause is a
        // file with no header row at all, where this lists the first contact's data
        // as the column names and the problem becomes obvious.
        message:
          found.length === 0
            ? "This file has no column headers. The first row must name the columns, including one called phone_number."
            : `No phone number column. Rename one column to phone_number — the file has ${found.map((header) => `"${header}"`).join(", ")}.`,
      },
    };
  }

  const referenceIndex = normalised.findIndex((header) =>
    REFERENCE_HEADERS.some((candidate) => normaliseHeader(candidate) === header),
  );

  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_CONTACT_ROWS) {
    return {
      ok: false,
      error: {
        kind: "too_many_rows",
        message: `This file has ${dataRows.length.toLocaleString("en-US")} rows. The limit is ${MAX_CONTACT_ROWS.toLocaleString("en-US")} per campaign.`,
      },
    };
  }

  const variableColumns = headers.filter(
    (header, index) => header !== "" && index !== numberIndex && index !== referenceIndex,
  );

  const contacts: CampaignContactInput[] = [];
  const rejected: RejectedContactRow[] = [];
  const duplicates: RejectedContactRow[] = [];

  const seenNumbers = new Set<string>();
  const seenReferences = new Set<string>();

  for (const [rowIndex, row] of dataRows.entries()) {
    // The header is line 1, so the first data row is line 2. This is the number the
    // user sees in their spreadsheet.
    const line = rowIndex + 2;

    // A blank line is not a rejected row. Files routinely end with one, and
    // reporting it as an error trains the user to ignore the error list.
    if (row.every((cell) => cell.trim() === "")) continue;

    const rawNumber = (row[numberIndex] ?? "").trim();

    if (rawNumber === "") {
      rejected.push({ line, reason: "No phone number." });
      continue;
    }

    // Spaces, hyphens, and bracketed dialling codes are how people write phone
    // numbers, and stripping them is not a guess about the number's meaning — every
    // one of those characters is punctuation. What is deliberately *not* done is
    // adding a country code: `e164Schema` says why. A bare national number could be
    // in any country, and guessing is how a call lands in the wrong one.
    const candidate = rawNumber.replace(/[\s()\-.]/g, "");

    const parsedNumber = e164Schema.safeParse(candidate);
    if (!parsedNumber.success) {
      rejected.push({
        line,
        reason: candidate.startsWith("+")
          ? "Not a valid international number. Expected a plus sign and 8 to 15 digits."
          : "Missing a country code. Write the number in full international format, for example +14155551234.",
        value: truncateCell(rawNumber),
      });
      continue;
    }

    const toNumber = parsedNumber.data;

    const rawReference = referenceIndex === -1 ? "" : (row[referenceIndex] ?? "").trim();

    if (rawReference !== "" && seenReferences.has(rawReference)) {
      duplicates.push({
        line,
        reason: `Repeats reference "${truncateCell(rawReference)}" from an earlier row.`,
        value: truncateCell(rawNumber),
      });
      continue;
    }

    // Deduplicated on the number as well as the reference. A list with the same
    // person twice under two reference ids is common — a CRM export joined against
    // itself — and the database's unique index only covers the reference, so
    // without this both rows load and that person is called twice.
    if (seenNumbers.has(toNumber)) {
      duplicates.push({
        line,
        reason: "This number already appears earlier in the file.",
        value: truncateCell(rawNumber),
      });
      continue;
    }

    // Every other column becomes a prompt variable. Empty cells are dropped rather
    // than stored as empty strings, so `{company}` substituting to nothing is
    // distinguishable from a column that was never supplied.
    const variables: Record<string, string> = {};
    for (const [cellIndex, header] of headers.entries()) {
      if (cellIndex === numberIndex || cellIndex === referenceIndex) continue;
      if (header === "") continue;
      const value = (row[cellIndex] ?? "").trim();
      if (value !== "") variables[header] = value;
    }

    // Parsed through the schema rather than assembled and trusted, so the row that
    // reaches the database has been through the same validation an API caller's row
    // would be. Assigned rather than spread conditionally, because `referenceId` is
    // optional and an explicit `undefined` is a different type under
    // `exactOptionalPropertyTypes`.
    const input: CampaignContactInput = { toNumber, variables };
    if (rawReference !== "") input.referenceId = rawReference;

    const parsedRow = campaignContactInputSchema.safeParse(input);
    if (!parsedRow.success) {
      rejected.push({
        line,
        // The schema's own message, which names the field that failed — a
        // `referenceId` over 200 characters is the realistic case here, and a
        // generic "invalid row" would leave the user hunting for it.
        reason: parsedRow.error.issues[0]?.message ?? "This row could not be read.",
        value: truncateCell(rawNumber),
      });
      continue;
    }

    contacts.push(parsedRow.data);
    seenNumbers.add(toNumber);
    if (rawReference !== "") seenReferences.add(rawReference);
  }

  return { ok: true, value: { contacts, rejected, variableColumns, duplicates } };
}
