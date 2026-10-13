import type { BadgeTone } from "@voxai/ui";

/**
 * How ingestion states are named in the dashboard, and what the ingester actually
 * accepts.
 *
 * ## Why the states are a string union rather than a Zod enum
 *
 * `knowledge_base.status` and `knowledge_source.status` are plain `text` columns with a
 * `"pending"` default and no `$type<>()` annotation — unlike `campaign.status`, which is
 * typed. So a row can hold anything the worker has ever written, and the presentation
 * has to cope with a value it does not recognise rather than crashing a page over it.
 * `presentIngestStatus` is total for that reason.
 *
 * That untyped column is worth calling out as a schema gap: the four states below are a
 * convention shared between `knowledge-ingest.ts` and this file, enforced nowhere.
 */

/** The states the worker writes. See `apps/worker/src/jobs/knowledge-ingest.ts`. */
export const ingestStatuses = ["pending", "processing", "ready", "failed"] as const;
export type IngestStatus = (typeof ingestStatuses)[number];

export type IngestPresentation = {
  readonly label: string;
  readonly tone: BadgeTone;
  /** What the state means for the agent, which is the part that matters. */
  readonly meaning: string;
};

const presentation = {
  pending: {
    label: "Queued",
    tone: "neutral",
    // The honest version: queued means nothing has happened yet, and an agent
    // retrieving now gets nothing from this source.
    meaning: "Waiting to be indexed. The agent cannot quote from it yet.",
  },
  processing: {
    label: "Indexing",
    tone: "info",
    meaning: "Being fetched, split, and embedded.",
  },
  ready: {
    label: "Searchable",
    tone: "success",
    meaning: "Indexed. The agent can quote from it mid-call.",
  },
  failed: {
    label: "Failed",
    tone: "danger",
    meaning: "Not indexed, so the agent cannot see any of it.",
  },
} as const satisfies Record<IngestStatus, IngestPresentation>;

/**
 * Presents any status string, including one this build does not know.
 *
 * Total rather than a lookup, because the column is untyped `text`: a value written by
 * a newer worker must render as something rather than throwing on a page that lists
 * twenty sources.
 */
export function presentIngestStatus(status: string): IngestPresentation {
  if (status in presentation) {
    // SAFETY: the `in` check above established that `status` is one of this object's
    // own keys, which is exactly what `IngestStatus` enumerates. The assertion narrows
    // the index type only; it does not assume a value is present.
    return presentation[status as IngestStatus];
  }
  return {
    label: status,
    tone: "neutral",
    meaning: "An ingestion state this version does not recognise.",
  };
}

/**
 * File types the ingester will read, as extensions for a file picker's `accept`.
 *
 * Derived from `apps/worker/src/text/extract.ts`, which is the module that decides.
 * Kept narrow deliberately: the worker classifies by magic number first, so a `.pdf`
 * renamed to `.txt` is still refused, and offering it here would produce an upload that
 * appears to work and then fails.
 */
export const ACCEPTED_SOURCE_EXTENSIONS = ".txt,.md,.markdown,.html,.htm,.csv,.json";

/**
 * What the ingester refuses, and why, in the user's words.
 *
 * This exists because the refusal is a deliberate scope decision rather than a bug, and
 * a UI that lets a PDF upload succeed and then shows a failed row hours later is worse
 * than one that says so up front. `extract.ts` puts it plainly: pulling readable-looking
 * ASCII out of a PDF's raw bytes produces text that is 90% correct and silently corrupt
 * in the other 10%, and a knowledge base built on that gives the agent wrong answers to
 * quote at a caller with nothing reporting a failure.
 */
export const UNSUPPORTED_SOURCE_NOTE =
  "PDF, Word, and Excel files are refused rather than half-read. Extracting text from them needs a real parser, and the alternative — scraping readable bytes out of the file — produces text that is mostly right and silently wrong in places, which the agent would then quote to a caller. Convert to plain text, Markdown, HTML, or CSV first.";

/**
 * Whether a filename looks like something the ingester will refuse.
 *
 * A pre-flight courtesy, not validation: the worker checks the bytes themselves, which
 * is the only check that cannot be fooled. This catches the common case at the point the
 * user picks the file, so the feedback is immediate rather than arriving as a failed row.
 */
export function looksUnsupported(fileName: string): boolean {
  return /\.(pdf|docx?|xlsx?|pptx?|rtf|odt|pages|numbers|key)$/i.test(fileName.trim());
}
