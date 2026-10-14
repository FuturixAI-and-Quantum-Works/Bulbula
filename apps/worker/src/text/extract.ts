import { appError, err, ok, type Result } from "@voxai/core";

/**
 * Getting plain text out of a fetched source.
 *
 * Two kinds arrive: a URL to scrape and an uploaded file. Both reduce to "bytes plus a
 * content type", so this module takes exactly that and hands back text ready for
 * `chunkText`.
 *
 * ## What is supported, and what is refused
 *
 * HTML, plain text, Markdown, CSV, and JSON. **PDF and Office documents are refused
 * with a clear message rather than mangled**, and that is a deliberate scope decision
 * rather than an oversight: extracting text from a PDF needs a real parser, and the
 * alternative — pulling readable-looking ASCII out of the raw bytes — produces text
 * that is 90% correct and silently corrupt in the other 10%. A knowledge base built on
 * that gives the agent wrong answers to quote at a caller, with nothing anywhere
 * reporting a failure. A refusal the customer can see is strictly better than a
 * corrupt ingest they cannot.
 *
 * Adding PDF support means adding a parser dependency and testing it against real
 * documents, which is a slice of its own.
 */

/** Hard ceiling on a source, before extraction. */
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

/**
 * Ceiling on extracted text.
 *
 * A 25MB HTML file can expand past anything reasonable once tags are stripped, and
 * embedding a million chunks from one source would cost more than the customer's plan.
 * Truncated with a warning rather than refused, because most of the value of a long
 * document is near its start.
 */
const MAX_TEXT_CHARACTERS = 2_000_000;

export type ExtractedText = {
  readonly text: string;
  /** True when `MAX_TEXT_CHARACTERS` cut the document short. */
  readonly truncated: boolean;
  /** A title, when the source carried one. Becomes chunk metadata. */
  readonly title?: string;
};

/**
 * Extracts text from fetched bytes.
 *
 * `contentType` is the server's claim, and `origin` is the filename or URL. Both are
 * consulted, because neither is reliable alone: a server serving a `.md` file as
 * `application/octet-stream` is common, and so is a URL with no extension.
 */
export function extractText(params: {
  readonly bytes: Uint8Array;
  readonly contentType: string | null;
  readonly origin: string;
}): Result<ExtractedText> {
  if (params.bytes.byteLength > MAX_SOURCE_BYTES) {
    return err(
      appError(
        "invalid_input",
        `This source is ${Math.round(params.bytes.byteLength / 1_048_576)}MB. The limit is ${MAX_SOURCE_BYTES / 1_048_576}MB.`,
        { details: { byteSize: params.bytes.byteLength }, retryable: false },
      ),
    );
  }

  if (params.bytes.byteLength === 0) {
    return err(
      appError("invalid_input", "This source is empty.", {
        details: { origin: params.origin },
        retryable: false,
      }),
    );
  }

  const kind = classify({
    contentType: params.contentType,
    origin: params.origin,
    bytes: params.bytes,
  });

  if (kind === "unsupported_binary") {
    return err(
      appError(
        "invalid_input",
        "This file type cannot be read yet. Upload the content as plain text, Markdown, HTML, or CSV.",
        {
          details: {
            origin: params.origin,
            // The declared type, which is a header value rather than a secret.
            contentType: params.contentType ?? "unknown",
          },
          retryable: false,
        },
      ),
    );
  }

  // `fatal: false`, so a file with one malformed byte sequence yields replacement
  // characters instead of throwing away the whole document. A corrupt byte in a long
  // policy PDF-turned-text should not fail the ingest.
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(params.bytes);

  const extracted = kind === "html" ? stripHtml(decoded) : { text: decoded };

  const truncated = extracted.text.length > MAX_TEXT_CHARACTERS;
  const text = truncated ? extracted.text.slice(0, MAX_TEXT_CHARACTERS) : extracted.text;

  if (text.trim() === "") {
    return err(
      appError("invalid_input", "No readable text was found in this source.", {
        details: { origin: params.origin },
        retryable: false,
      }),
    );
  }

  // Assigned rather than spread conditionally, so a source with no title has no `title`
  // key at all. `ExtractedText.title` is optional, and under
  // `exactOptionalPropertyTypes` an explicit `undefined` is a different type from a
  // missing key.
  const result: ExtractedTextDraft = { text, truncated };
  if (extracted.title !== undefined) {
    result.title = extracted.title;
  }

  return ok(result);
}

/**
 * A mutable `ExtractedText` under construction.
 *
 * Named so the optional `title` can be assigned only when present, which is the one way
 * to leave a property genuinely absent under `exactOptionalPropertyTypes`. Same pattern
 * as `AppErrorDraft` in `@voxai/core`'s `result.ts`.
 */
type ExtractedTextDraft = {
  -readonly [Key in keyof ExtractedText]: ExtractedText[Key];
};

/** What kind of document the bytes hold. */
type SourceKind = "html" | "text" | "unsupported_binary";

/**
 * Decides how to treat the bytes.
 *
 * The magic-number check comes first and overrides both the content type and the
 * extension, because it is the only one of the three the customer cannot get wrong.
 */
function classify(params: {
  readonly contentType: string | null;
  readonly origin: string;
  readonly bytes: Uint8Array;
}): SourceKind {
  if (looksBinary(params.bytes)) return "unsupported_binary";

  const type = (params.contentType ?? "").toLowerCase();
  if (type.includes("html") || type.includes("xhtml")) return "html";
  if (type.includes("pdf")) return "unsupported_binary";

  const origin = params.origin.toLowerCase();
  if (origin.endsWith(".html") || origin.endsWith(".htm")) return "html";
  if (origin.endsWith(".pdf") || origin.endsWith(".docx") || origin.endsWith(".doc")) {
    return "unsupported_binary";
  }

  // A URL with no extension serving no useful content type. Sniffed, because a
  // scraped page is far more likely to be HTML than anything else.
  if (/^\s*<(!doctype|html)/i.test(new TextDecoder().decode(params.bytes.slice(0, 200)))) {
    return "html";
  }

  return "text";
}

/**
 * Whether the bytes are a binary format rather than text.
 *
 * Checks the signatures we specifically want to refuse by name, then falls back to
 * looking for NUL bytes — which valid UTF-8 text never contains and virtually every
 * binary format does within its first kilobyte.
 */
function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.slice(0, 8);
  // `%PDF`
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return true;
  // `PK\x03\x04`: a zip, which is what .docx and .xlsx are.
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return true;

  const sample = bytes.slice(0, 1024);
  return sample.includes(0);
}

/**
 * Turns HTML into readable text.
 *
 * A regex pass rather than a parser, and the tradeoff is worth being explicit about: a
 * real DOM parser handles malformed markup and nested `<script>` edge cases correctly,
 * at the cost of a dependency. What this needs to get right is narrower — remove the
 * content that is not prose, keep block structure so `chunkText` has paragraph
 * boundaries to split on — and the failure mode of a missed tag is a stray angle
 * bracket in a chunk rather than corrupted meaning.
 *
 * The ordering below is load-bearing. `<script>` and `<style>` bodies must go *before*
 * tags are stripped, or their contents survive as text and a knowledge base ends up
 * full of minified JavaScript.
 */
function stripHtml(html: string): StrippedHtml {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch?.[1] === undefined ? undefined : decodeEntities(titleMatch[1]).trim();

  const text = html
    // Comments first: a conditional comment can contain markup that would otherwise
    // be interpreted below.
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    // Navigation and boilerplate. Dropping these is what separates the article from
    // the site furniture, and the furniture is what makes retrieval return a cookie
    // banner in answer to a product question.
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    // Block-level closes become paragraph breaks, so the chunker has real boundaries
    // to prefer. Without this the whole page is one line and every split falls through
    // to the sentence separator.
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote)>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    // Everything else.
    .replace(/<[^>]+>/g, " ");

  // Assigned rather than spread conditionally: a page with no `<title>`, or an empty
  // one, must yield no `title` key at all.
  const stripped: StrippedHtmlDraft = { text: decodeEntities(text) };
  if (title !== undefined && title !== "") {
    stripped.title = title;
  }
  return stripped;
}

/** What `stripHtml` returns. Named so its optional `title` can be assigned, not spread. */
type StrippedHtml = {
  readonly text: string;
  readonly title?: string;
};

/** A mutable `StrippedHtml` under construction, so `title` can be left genuinely absent. */
type StrippedHtmlDraft = {
  -readonly [Key in keyof StrippedHtml]: StrippedHtml[Key];
};

/**
 * Decodes the handful of entities that matter.
 *
 * Not a complete table. These five plus numeric references cover essentially all of
 * what appears in prose, and an unrecognised entity surviving as `&hellip;` in a chunk
 * is cosmetic rather than a correctness problem. `&amp;` is decoded last so
 * `&amp;lt;` does not become `<`.
 */
function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const point = Number.parseInt(code, 10);
      // Bounded to valid Unicode. `fromCodePoint` throws above 0x10FFFF, and a
      // malformed entity should not fail the whole ingest.
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
    })
    .replace(/&amp;/gi, "&");
}
