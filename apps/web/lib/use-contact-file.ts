"use client";

import { useState } from "react";
import { parseContactCsv, type ParsedContactList } from "@voxai/core";

/**
 * Reading a contact file in the browser, and holding what came out of it.
 *
 * One hook so the campaign form and the new-list form read a file the same way and can
 * lay the result out differently: the form holds the state, and the pieces that show the
 * file, the split, the preview and the problems are separate components that each take
 * what they need from it.
 *
 * Parsing happens here rather than on the server because the user needs to see what was
 * wrong before they commit, and a round trip per correction is a slow way to fix a
 * spreadsheet. The server parses again on submit, so this is a preview, not the
 * validation of record.
 */

/** Ceiling on a file we will read into memory in the browser. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export type ContactFile = {
  /** The chosen file's name, or `undefined` before one is chosen. */
  readonly fileName: string | undefined;
  /** What was read from it, for the line under the name: "1,284 rows read, 212 KB". */
  readonly detail: string | undefined;
  /** The result of the parse, or `null` before a file, after a clear, or when it was unusable. */
  readonly parsed: ParsedContactList | null;
  /** Why the file could not be used at all, when it could not. */
  readonly error: string | null;
  readonly isReading: boolean;
  /** Reads a file, or clears the selection with `null`. */
  readonly choose: (file: File | null) => Promise<void>;
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${Math.max(Math.round(bytes / 1024), 1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function rowsRead(parsed: ParsedContactList): number {
  return parsed.contacts.length + parsed.duplicates.length + parsed.rejected.length;
}

export function useContactFile(
  /**
   * Called whenever the usable list changes, with `null` when the file was cleared or
   * could not be used at all.
   */
  onContactsChange: (parsed: ParsedContactList | null) => void,
): ContactFile {
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [fileSize, setFileSize] = useState(0);
  const [parsed, setParsed] = useState<ParsedContactList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);

  async function choose(file: File | null): Promise<void> {
    setParsed(null);
    setError(null);
    onContactsChange(null);

    if (file === null) {
      setFileName(undefined);
      setFileSize(0);
      return;
    }

    setFileName(file.name);
    setFileSize(file.size);

    if (file.size > MAX_FILE_BYTES) {
      setError(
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
      setError(result.error.message);
      return;
    }

    setParsed(result.value);
    // A file whose every row failed is not a usable list, even though it parsed.
    onContactsChange(result.value.contacts.length === 0 ? null : result.value);
  }

  const detail =
    parsed === null
      ? undefined
      : `${rowsRead(parsed).toLocaleString("en-US")} rows read, ${formatSize(fileSize)}`;

  return { fileName, detail, parsed, error, isReading, choose };
}
