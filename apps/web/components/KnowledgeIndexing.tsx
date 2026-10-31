import Link from "next/link";
import { RefreshIcon } from "@hugeicons/core-free-icons";
import { ProgressBar, Stack, Status, Text, TextLink } from "@voxai/ui";
import {
  knowledgeBasePresentation,
  knowledgeBaseState,
  type SourceCounts,
} from "../lib/knowledge-status";

/**
 * The "Indexing" cell of the knowledge base list: one state, then the one fact a reader
 * needs next, which is how far along it is, what went wrong, or what to do.
 */

export type KnowledgeIndexingProps = {
  baseId: string;
  counts: SourceCounts;
  /** The reason the base gives for a failure, shown only when a document failed. */
  errorMessage: string | null;
};

export function KnowledgeIndexing({ baseId, counts, errorMessage }: KnowledgeIndexingProps) {
  const state = knowledgeBaseState(counts);
  const total = counts.ready + counts.waiting + counts.failed;
  const { label, tone } = knowledgeBasePresentation[state];

  if (state === "empty") {
    return (
      <Stack gap="xs" align="start">
        <Status size="sm" tone={tone}>
          {label}
        </Status>
        <TextLink as={Link} href={`/knowledge/${baseId}`} variant="inline">
          <Text as="span" size="xs" tone="inherit">
            Add a document
          </Text>
        </TextLink>
      </Stack>
    );
  }

  // Some documents are done and others are still on their way: show how far along.
  if (state === "waiting" && counts.ready > 0) {
    return (
      <Stack gap="xs" align="stretch">
        <Status size="sm" tone="info" icon={RefreshIcon}>
          Indexing
        </Status>
        <ProgressBar
          size="sm"
          label="Documents indexed"
          total={total}
          segments={[{ value: counts.ready, label: "indexed", tone: "accent" }]}
        />
        <Text size="xs" tone="subtle">
          {counts.ready} of {total} documents indexed
        </Text>
        {counts.failed === 0 ? null : (
          <Text size="xs" tone="danger">
            {counts.failed === 1
              ? "1 document failed to index."
              : `${counts.failed} documents failed to index.`}
          </Text>
        )}
      </Stack>
    );
  }

  return (
    <Stack gap="xs" align="start">
      <Status size="sm" tone={tone}>
        {label}
      </Status>
      {state === "ready" ? (
        <Text size="xs" tone="subtle">
          Every document indexed
        </Text>
      ) : null}
      {state === "waiting" ? (
        <Text size="xs" tone="subtle">
          Agents can&apos;t use it yet
        </Text>
      ) : null}
      {state === "waiting" && counts.failed > 0 ? (
        <Text size="xs" tone="danger">
          {counts.failed === 1
            ? "1 document failed to index."
            : `${counts.failed} documents failed to index.`}
        </Text>
      ) : null}
      {state === "partial" || state === "failed" ? (
        <Text size="xs" tone="danger">
          {errorMessage ??
            (state === "failed"
              ? "No document could be indexed."
              : `${counts.failed} of ${total} documents failed to index.`)}
        </Text>
      ) : null}
    </Stack>
  );
}
