import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft01Icon,
  BookOpen01Icon,
  File01Icon,
  InformationCircleIcon,
  Link01Icon,
} from "@hugeicons/core-free-icons";
import { and, asc, eq } from "drizzle-orm";
import { allProviders } from "@voxai/core";
import { getDb, listCredentials, schema } from "@voxai/db";
import {
  Badge,
  ButtonLink,
  Callout,
  Card,
  DescriptionList,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  StatTile,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  type DescriptionItem,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import { presentIngestStatus } from "../../../../lib/knowledge-status";
import { AddSourceForm } from "../../../../components/AddSourceForm";
import { DeleteSourceButton } from "../../../../components/DeleteSourceButton";
import {
  EmbeddingSettingsForm,
  type EmbeddingCredentialOption,
} from "../../../../components/EmbeddingSettingsForm";

export const metadata: Metadata = { title: "Knowledge base" };

/**
 * One knowledge base and the documents in it.
 *
 * ## Why per-source state is the whole point
 *
 * A document that uploaded but failed to index is invisible to the agent while looking
 * present to the user, and that gap is where "the agent does not know about our new
 * prices" comes from. The worker makes it worse in a defensible way: a `failed` source
 * does *not* stop the base being marked `ready`, deliberately, so one bad document among
 * twenty leaves the base searchable with a hole in it. Nothing but a per-source list
 * shows that, which is why the reason for each failure is a column here rather than a
 * detail behind a click.
 */

/** Formats a byte count for a table cell. */
function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export default async function KnowledgeBaseDetailPage({
  params,
}: PageProps<"/knowledge/[knowledgeBaseId]">) {
  const { knowledgeBaseId } = await params;
  const { workspace } = await requireWorkspace(`/knowledge/${knowledgeBaseId}`);

  const db = getDb();

  // Workspace-scoped, which is the ownership check as well as the read: another
  // tenant's id finds nothing and falls through to `notFound`.
  const baseRows = await db
    .select({
      id: schema.knowledgeBase.id,
      name: schema.knowledgeBase.name,
      description: schema.knowledgeBase.description,
      status: schema.knowledgeBase.status,
      errorMessage: schema.knowledgeBase.errorMessage,
      chunkSize: schema.knowledgeBase.chunkSize,
      chunkOverlap: schema.knowledgeBase.chunkOverlap,
      embeddingBaseUrl: schema.knowledgeBase.embeddingBaseUrl,
      embeddingModel: schema.knowledgeBase.embeddingModel,
      embeddingDimensions: schema.knowledgeBase.embeddingDimensions,
      embeddingCredentialProvider: schema.knowledgeBase.embeddingCredentialProvider,
      topK: schema.knowledgeBase.topK,
    })
    .from(schema.knowledgeBase)
    .where(
      and(
        eq(schema.knowledgeBase.id, knowledgeBaseId),
        eq(schema.knowledgeBase.workspaceId, workspace.id),
      ),
    )
    .limit(1);

  const base = baseRows[0];
  if (base === undefined) {
    notFound();
  }

  const sources = await db
    .select({
      id: schema.knowledgeSource.id,
      kind: schema.knowledgeSource.kind,
      origin: schema.knowledgeSource.origin,
      mimeType: schema.knowledgeSource.mimeType,
      byteSize: schema.knowledgeSource.byteSize,
      status: schema.knowledgeSource.status,
      errorMessage: schema.knowledgeSource.errorMessage,
      chunkCount: schema.knowledgeSource.chunkCount,
      createdAt: schema.knowledgeSource.createdAt,
    })
    .from(schema.knowledgeSource)
    .where(eq(schema.knowledgeSource.knowledgeBaseId, knowledgeBaseId))
    .orderBy(asc(schema.knowledgeSource.createdAt));

  const presentation = presentIngestStatus(base.status);
  const mayAdminister = canAdminister(workspace.role);

  // Connected providers whose credential has an API key, which is the field the
  // worker sends. Only read for an admin, who is the only one shown the form.
  const credentialOptions: EmbeddingCredentialOption[] = [];
  if (mayAdminister) {
    const connected = new Set(
      (await listCredentials({ workspaceId: workspace.id })).map((summary) => summary.provider),
    );
    const named = new Map<string, string>();
    for (const provider of allProviders) {
      if (
        connected.has(provider.id) &&
        !named.has(provider.id) &&
        provider.credentials.some((field) => field.key === "apiKey")
      ) {
        named.set(provider.id, provider.name);
      }
    }
    for (const [id, name] of named) credentialOptions.push({ id, name });

    // A saved provider that has since been disconnected stays selectable, so the form
    // shows what is configured rather than quietly switching to another key.
    const configured = base.embeddingCredentialProvider;
    if (configured !== null && !named.has(configured)) {
      const catalogName = allProviders.find((provider) => provider.id === configured)?.name;
      credentialOptions.push({
        id: configured,
        name: `${catalogName ?? configured} (not connected)`,
      });
    }
  }

  const totalChunks = sources.reduce((sum, source) => sum + source.chunkCount, 0);
  const failed = sources.filter((source) => source.status === "failed");
  const notIndexed = sources.filter(
    (source) => source.status === "pending" || source.status === "processing",
  );

  const settings: readonly DescriptionItem[] = [
    {
      term: "Passage size",
      // Both numbers together, because the overlap only makes sense relative to the
      // size — and the reason for having one at all is worth stating.
      value: `${base.chunkSize} characters, overlapping by ${base.chunkOverlap}`,
    },
    {
      term: "Passages per answer",
      value: String(base.topK),
    },
    {
      term: "Embedding endpoint",
      value: (
        <Text size="sm" mono className="wrap-anywhere">
          {base.embeddingBaseUrl}
        </Text>
      ),
    },
    {
      term: "Embedding model",
      value: (
        <Text size="sm" mono>
          {base.embeddingModel}
        </Text>
      ),
    },
    {
      term: "Vector width",
      value: `${base.embeddingDimensions} dimensions`,
    },
  ];

  return (
    <PageBody>
      <Stack gap="lg">
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/knowledge"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All knowledge bases
          </ButtonLink>
        </Row>

        <PageHeader
          eyebrow="Knowledge base"
          title={base.name}
          description={base.description ?? presentation.meaning}
          actions={
            <Badge tone={presentation.tone} size="md">
              {presentation.label}
            </Badge>
          }
        />
      </Stack>

      {/*
        The gap the base's own status hides, stated before anything else. A `ready` base
        with failed sources is searchable and incomplete, and the badge above says only
        the first half.
      */}
      {failed.length > 0 ? (
        <Callout
          tone="warning"
          title={`${failed.length} ${failed.length === 1 ? "source is" : "sources are"} not indexed, and the agent cannot see ${failed.length === 1 ? "it" : "them"}`}
          icon={<Icon icon={InformationCircleIcon} />}
        >
          {/*
            Whether the *rest* of the base still works depends on how many passages
            survived, not on how many sources failed. Claiming "still searchable" on a
            base with nothing indexed would be the exact false reassurance this page
            exists to prevent — a base whose only document was refused is not partly
            usable, it is empty.
          */}
          {totalChunks > 0
            ? `The rest of this base is still searchable — one failed document does not make the others unusable — but answers will not draw on ${failed.length === 1 ? "that source" : "those sources"}.`
            : `Nothing in this base is indexed, so an agent using it will retrieve nothing at all rather than fall back to its prompt.`}{" "}
          The reason for each is in the table below.
        </Callout>
      ) : null}

      {base.errorMessage === null ? null : (
        <Callout tone="danger" title="The last indexing run failed">
          {base.errorMessage}
        </Callout>
      )}

      <Card elevation="flat">
        <Row gap="lg" align="stretch" className="grid grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Sources"
            value={String(sources.length)}
            detail="Pages and files in this base"
          />
          <StatTile
            label="Searchable passages"
            value={totalChunks.toLocaleString("en-US")}
            detail="What the agent can actually retrieve"
          />
          <StatTile
            label="Not indexed"
            value={String(notIndexed.length)}
            detail={
              notIndexed.length === 0 ? "Everything has been processed" : "Queued or in progress"
            }
          />
          <StatTile
            label="Failed"
            value={String(failed.length)}
            detail={failed.length === 0 ? "No failures" : "Invisible to the agent"}
          />
        </Row>
      </Card>

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <Row gap="sm" align="center" justify="between" className="p-4 pb-2">
            <Heading level={2} size="sm">
              Sources
            </Heading>
          </Row>

          {sources.length === 0 ? (
            <EmptyState
              compact
              icon={<Icon icon={BookOpen01Icon} size="lg" />}
              title="No sources yet"
              description="Add a page and the agent can quote from it once it has been indexed."
            />
          ) : (
            <Table caption="Sources in this knowledge base, oldest first">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Source</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                  <TableHeaderCell align="end">Passages</TableHeaderCell>
                  <TableHeaderCell align="end">Size</TableHeaderCell>
                  <TableHeaderCell>What happened</TableHeaderCell>
                  {mayAdminister ? (
                    <TableHeaderCell labelHidden align="end">
                      Actions
                    </TableHeaderCell>
                  ) : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {sources.map((source) => {
                  const sourcePresentation = presentIngestStatus(source.status);

                  return (
                    <TableRow key={source.id}>
                      <TableCell>
                        <Row gap="sm" align="center" wrap={false}>
                          <Icon
                            icon={source.kind === "url" ? Link01Icon : File01Icon}
                            size="sm"
                            // The kind is already in the origin's shape — a URL looks
                            // like a URL — so the glyph is decoration rather than the
                            // only signal.
                          />
                          <Stack gap="none" className="min-w-0">
                            {source.kind === "url" ? (
                              // A real link, so it can be opened and checked. `rel` is
                              // set because this is a customer-supplied outbound URL.
                              <a
                                href={source.origin}
                                target="_blank"
                                rel="noopener noreferrer nofollow"
                                className="text-sm text-accent-foreground wrap-anywhere"
                              >
                                {source.origin}
                              </a>
                            ) : (
                              <Text size="sm" className="wrap-anywhere">
                                {source.origin}
                              </Text>
                            )}
                            {source.mimeType === null ? null : (
                              <Text size="xs" tone="subtle" mono>
                                {source.mimeType}
                              </Text>
                            )}
                          </Stack>
                        </Row>
                      </TableCell>

                      <TableCell nowrap>
                        <Badge tone={sourcePresentation.tone} size="sm">
                          {sourcePresentation.label}
                        </Badge>
                      </TableCell>

                      <TableCell align="end" nowrap tabular>
                        {source.chunkCount === 0 ? (
                          <Text size="sm" tone="subtle">
                            —
                          </Text>
                        ) : (
                          source.chunkCount.toLocaleString("en-US")
                        )}
                      </TableCell>

                      <TableCell align="end" nowrap tabular>
                        {formatBytes(source.byteSize)}
                      </TableCell>

                      <TableCell>
                        {/*
                          The failure reason, verbatim from the worker. `AppError`'s
                          contract is that its message is written for the customer, and
                          `knowledge-ingest.ts` stores it on the row precisely so this
                          column can show it — so it is rendered as-is rather than being
                          replaced with something generic.
                        */}
                        <Text size="sm" tone={source.status === "failed" ? "danger" : "muted"}>
                          {source.errorMessage ?? sourcePresentation.meaning}
                        </Text>
                      </TableCell>

                      {mayAdminister ? (
                        <TableCell align="end" nowrap>
                          <DeleteSourceButton
                            knowledgeBaseId={base.id}
                            sourceId={source.id}
                            origin={source.origin}
                            chunkCount={source.chunkCount}
                          />
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Card>

      {mayAdminister ? (
        <Card elevation="flat">
          <Stack gap="md">
            <Heading level={2} size="sm">
              Add a source
            </Heading>
            <AddSourceForm knowledgeBaseId={base.id} />
          </Stack>
        </Card>
      ) : null}

      <Card elevation="flat">
        <Stack gap="md">
          <Heading level={2} size="sm">
            Indexing settings
          </Heading>
          <DescriptionList items={settings} layout="columns" />
          <Text size="xs" tone="subtle">
            {/*
              Why changing the model is not a simple edit. Stated because it is the
              obvious next question when a model name is on screen, and the answer is
              non-obvious: vectors from two models are not comparable, and mixing them
              returns confident nonsense.
            */}
            Changing the endpoint, model, or dimensions re-indexes everything: vectors from two
            different models are not comparable, and mixing them returns confident nonsense rather
            than an error.
          </Text>
        </Stack>
      </Card>

      {mayAdminister ? (
        <Card elevation="flat">
          <Stack gap="md">
            <Heading level={2} size="sm">
              Embedding model
            </Heading>
            <EmbeddingSettingsForm
              knowledgeBaseId={base.id}
              baseUrl={base.embeddingBaseUrl}
              model={base.embeddingModel}
              dimensions={base.embeddingDimensions}
              credentialProvider={base.embeddingCredentialProvider}
              credentialOptions={credentialOptions}
            />
          </Stack>
        </Card>
      ) : null}
    </PageBody>
  );
}
