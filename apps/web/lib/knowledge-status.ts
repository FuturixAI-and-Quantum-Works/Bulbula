import type { StatusTone } from "@voxai/ui";

/**
 * How ingestion states are named in the dashboard.
 *
 * `knowledge_base.status` and `knowledge_source.status` are plain `text` columns with no
 * `$type<>()` annotation, so a row can hold anything the worker has ever written. The
 * per-source presentation is total for that reason: a value a newer worker wrote must
 * render as something rather than throw on a page that lists twenty sources.
 *
 * A base has no state of its own here. `knowledgeBaseState` derives it from its sources,
 * because the base column is a rollup only the worker maintains and it goes stale.
 */

/** The states the worker writes. See `apps/worker/src/jobs/knowledge-ingest.ts`. */
export const ingestStatuses = ["pending", "processing", "ready", "failed"] as const;
export type IngestStatus = (typeof ingestStatuses)[number];

export type IngestPresentation = {
  readonly label: string;
  readonly tone: StatusTone;
  readonly meaning: string;
};

const presentation = {
  pending: {
    label: "Waiting to index",
    tone: "neutral",
    meaning: "Not indexed yet, so agents can't use it.",
  },
  processing: {
    label: "Indexing",
    tone: "info",
    meaning: "Being read and split into passages.",
  },
  ready: {
    label: "Indexed",
    tone: "success",
    meaning: "Indexed and ready for agents to use.",
  },
  failed: {
    label: "Failed to index",
    tone: "danger",
    meaning: "Not indexed, so agents can't use it.",
  },
} as const satisfies Record<IngestStatus, IngestPresentation>;

export function presentIngestStatus(status: string): IngestPresentation {
  if (status in presentation) {
    // SAFETY: the `in` check established that `status` is one of this object's own keys,
    // which is exactly what `IngestStatus` enumerates.
    return presentation[status as IngestStatus];
  }
  return {
    label: status,
    tone: "neutral",
    meaning: "A state this version does not recognise.",
  };
}

/** Sources of one base, grouped the way the base's state reads them. */
export type SourceCounts = {
  readonly ready: number;
  /** Pending and processing: nothing the agent can use yet, and not a failure. */
  readonly waiting: number;
  readonly failed: number;
};

export const knowledgeBaseStates = ["empty", "waiting", "ready", "partial", "failed"] as const;
export type KnowledgeBaseState = (typeof knowledgeBaseStates)[number];

/** Tallies per-source status strings. An unrecognised status counts as waiting. */
export function countSources(statuses: Iterable<string>): SourceCounts {
  let ready = 0;
  let waiting = 0;
  let failed = 0;
  for (const status of statuses) {
    if (status === "ready") ready += 1;
    else if (status === "failed") failed += 1;
    else waiting += 1;
  }
  return { ready, waiting, failed };
}

export function knowledgeBaseState(counts: SourceCounts): KnowledgeBaseState {
  if (counts.ready + counts.waiting + counts.failed === 0) return "empty";
  if (counts.waiting > 0) return "waiting";
  if (counts.failed > 0) return counts.ready > 0 ? "partial" : "failed";
  return "ready";
}

export type KnowledgeBasePresentation = {
  readonly label: string;
  readonly tone: StatusTone;
  readonly meaning: string;
};

export const knowledgeBasePresentation = {
  empty: {
    label: "No sources",
    tone: "neutral",
    meaning: "Add a page to give agents something to look things up in.",
  },
  waiting: {
    label: "Waiting to index",
    tone: "neutral",
    meaning: "Not indexed yet, so agents can't use it.",
  },
  ready: {
    label: "Ready",
    tone: "success",
    meaning: "Every source is indexed.",
  },
  partial: {
    label: "Partly indexed",
    tone: "warning",
    meaning: "Some sources failed to index. The rest are ready.",
  },
  failed: {
    label: "Failed to index",
    tone: "danger",
    meaning: "No source could be indexed.",
  },
} as const satisfies Record<KnowledgeBaseState, KnowledgeBasePresentation>;

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The one plain line under a base's name: what is in it, or what went wrong. */
export function summarizeKnowledgeBase(counts: SourceCounts, passages: number): string {
  const total = counts.ready + counts.waiting + counts.failed;
  if (total === 0) return "No sources yet";
  if (counts.failed > 0) return `${counts.failed} of ${plural(total, "source")} failed to index`;
  if (passages === 0) return `${plural(total, "source")} · not indexed yet`;
  return `${plural(total, "source")} · ${plural(passages, "passage")}`;
}

/**
 * File types the ingester will read, as extensions for a file picker's `accept`.
 *
 * Derived from `apps/worker/src/text/extract.ts`, which classifies by magic number
 * first, so a `.pdf` renamed to `.txt` is still refused.
 */
export const ACCEPTED_SOURCE_EXTENSIONS = ".txt,.md,.markdown,.html,.htm,.csv,.json";

/**
 * Why PDF and Office files are refused. A refusal is a scope decision, not a bug:
 * `extract.ts` would rather fail than hand an agent text that is mostly right.
 */
export const UNSUPPORTED_SOURCE_NOTE =
  "PDF, Word, and Excel files can't be read reliably, so they are refused. Convert them to plain text, Markdown, HTML, or CSV first.";

/**
 * Whether a filename looks like something the ingester will refuse. A courtesy at the
 * moment of choosing; the worker checks the bytes, which cannot be fooled.
 */
export function looksUnsupported(fileName: string): boolean {
  return /\.(pdf|docx?|xlsx?|pptx?|rtf|odt|pages|numbers|key)$/i.test(fileName.trim());
}
