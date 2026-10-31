/**
 * What kind of document a knowledge source is, for the "Type" column and its glyph.
 *
 * Read from the file name, because that is what the user recognises. A page address is a
 * web page whatever its path ends in. The set is the one the ingester reads, so "File" is
 * only what a source shows when its name has an extension the ingester would refuse.
 */

export type SourceGlyph = "link" | "table" | "code" | "file";

export type SourceType = {
  readonly label: string;
  readonly glyph: SourceGlyph;
};

const BY_EXTENSION = {
  csv: { label: "CSV", glyph: "table" },
  json: { label: "JSON", glyph: "code" },
  html: { label: "HTML", glyph: "code" },
  htm: { label: "HTML", glyph: "code" },
  md: { label: "Markdown", glyph: "file" },
  markdown: { label: "Markdown", glyph: "file" },
  txt: { label: "Text", glyph: "file" },
} as const satisfies Record<string, SourceType>;

export function sourceType(kind: string, origin: string): SourceType {
  if (kind === "url") return { label: "Web page", glyph: "link" };
  const extension = origin.split(".").pop()?.toLowerCase() ?? "";
  if (Object.hasOwn(BY_EXTENSION, extension)) {
    // SAFETY: `hasOwn` established that `extension` is one of this object's own keys.
    return BY_EXTENSION[extension as keyof typeof BY_EXTENSION];
  }
  return { label: "File", glyph: "file" };
}
