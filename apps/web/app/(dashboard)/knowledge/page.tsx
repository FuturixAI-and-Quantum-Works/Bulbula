import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen01Icon } from "@hugeicons/core-free-icons";
import { count, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  Badge,
  Card,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { presentIngestStatus } from "../../../lib/knowledge-status";
import { CreateKnowledgeBaseDialog } from "../../../components/CreateKnowledgeBaseDialog";

export const metadata: Metadata = { title: "Knowledge" };

/**
 * Knowledge bases.
 *
 * What an agent can look things up in mid-call: a price list, an opening-hours page, a
 * returns policy. The distinction from the prompt is worth keeping clear — the prompt is
 * who the agent is, a knowledge base is what it can consult, and things that change
 * often belong in the second so the prompt does not have to be rewritten every time
 * they do.
 *
 * ## Why each row shows its sources' states rather than just the base's
 *
 * `knowledge_base.status` is a rollup the worker maintains, and its own rule is that a
 * base only becomes `ready` when nothing is still pending — but `failed` sources do
 * *not* block readiness, deliberately, so one bad document among twenty leaves the base
 * `ready` with a gap in it. A row showing only "Searchable" would hide exactly that. So
 * the count of failed sources is shown beside the status, which is the difference
 * between "the agent can search this" and "the agent can search most of this".
 */
export default async function KnowledgePage() {
  const { workspace } = await requireWorkspace("/knowledge");

  const db = getDb();

  /*
    The bases, with per-status source counts and a chunk total, in one query.

    Aggregated with `filter` clauses rather than fetched per base: a page of ten bases
    would otherwise be ten round trips for the source counts alone. The chunk count comes
    from summing `knowledge_source.chunkCount` rather than counting `knowledge_chunk`
    rows, which would mean a join against the largest table here to produce a number the
    source rows already hold.
  */
  const bases = await db
    .select({
      id: schema.knowledgeBase.id,
      name: schema.knowledgeBase.name,
      description: schema.knowledgeBase.description,
      status: schema.knowledgeBase.status,
      errorMessage: schema.knowledgeBase.errorMessage,
      embeddingModel: schema.knowledgeBase.embeddingModel,
      updatedAt: schema.knowledgeBase.updatedAt,
      sourceCount: count(schema.knowledgeSource.id),
      failedCount:
        sql<number>`count(${schema.knowledgeSource.id}) filter (where ${schema.knowledgeSource.status} = 'failed')::int`,
      pendingCount:
        sql<number>`count(${schema.knowledgeSource.id}) filter (where ${schema.knowledgeSource.status} in ('pending', 'processing'))::int`,
      chunkCount: sql<number>`coalesce(sum(${schema.knowledgeSource.chunkCount}), 0)::int`,
    })
    .from(schema.knowledgeBase)
    // Left join, so a base with no sources yet still appears — which is every base
    // immediately after it is created, and the one that most needs to be reachable.
    .leftJoin(
      schema.knowledgeSource,
      eq(schema.knowledgeSource.knowledgeBaseId, schema.knowledgeBase.id),
    )
    .where(eq(schema.knowledgeBase.workspaceId, workspace.id))
    .groupBy(schema.knowledgeBase.id)
    .orderBy(desc(schema.knowledgeBase.updatedAt));

  const mayAdminister = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        title="Knowledge"
        description="Documents an agent can search mid-conversation, so answers come from your material rather than the model's guess."
        actions={mayAdminister ? <CreateKnowledgeBaseDialog /> : undefined}
      />

      {bases.length === 0 ? (
        <Card padding="none" elevation="flat">
          <EmptyState
            icon={<Icon icon={BookOpen01Icon} size="display" />}
            title="No knowledge bases yet"
            description="Point one at a URL and an agent can search it while a call is happening instead of relying on what is in its prompt."
            action={mayAdminister ? <CreateKnowledgeBaseDialog /> : undefined}
          />
        </Card>
      ) : (
        /*
          Cards rather than a table. Each row carries a description, a status, and three
          counts that only make sense together — and the useful reading is per base
          rather than a column-by-column comparison, which is what a table is for.
        */
        <Stack gap="md">
          {bases.map((base) => {
            const presentation = presentIngestStatus(base.status);

            return (
              <Card key={base.id} elevation="flat">
                <Stack gap="md">
                  <Row gap="md" align="start" justify="between">
                    <Stack gap="xs" className="min-w-0">
                      <Row gap="sm" align="center">
                        <Heading level={2} size="sm">
                          <Link
                            href={`/knowledge/${base.id}`}
                            className="no-underline text-inherit hover:underline"
                          >
                            {base.name}
                          </Link>
                        </Heading>
                        <Badge tone={presentation.tone} size="sm">
                          {presentation.label}
                        </Badge>
                        {/*
                          The gap the base's own status hides. A `ready` base with failed
                          sources is searchable but incomplete, and the worker leaves it
                          `ready` on purpose — one bad PDF among twenty good documents
                          should not make the base unusable. Saying so here is the only
                          place that distinction surfaces.
                        */}
                        {base.failedCount > 0 ? (
                          <Badge tone="danger" size="sm">
                            {base.failedCount} failed
                          </Badge>
                        ) : null}
                        {base.pendingCount > 0 ? (
                          <Badge tone="neutral" size="sm">
                            {base.pendingCount} not indexed
                          </Badge>
                        ) : null}
                      </Row>

                      {base.description === null ? null : (
                        <Text size="sm" tone="muted" clamp={2}>
                          {base.description}
                        </Text>
                      )}
                    </Stack>
                  </Row>

                  <Text size="sm" tone="muted">
                    {base.sourceCount === 0
                      ? "No sources yet, so the agent has nothing to search."
                      : `${base.sourceCount} ${base.sourceCount === 1 ? "source" : "sources"} · ${base.chunkCount.toLocaleString("en-US")} searchable ${base.chunkCount === 1 ? "passage" : "passages"}`}
                  </Text>

                  {/*
                    A base-level failure, which is different from a failed source: the
                    ingester writes this when a source failed in a way that stops the
                    whole base being usable.
                  */}
                  {base.errorMessage === null ? null : (
                    <Text size="sm" tone="danger">
                      {base.errorMessage}
                    </Text>
                  )}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}
    </PageBody>
  );
}
