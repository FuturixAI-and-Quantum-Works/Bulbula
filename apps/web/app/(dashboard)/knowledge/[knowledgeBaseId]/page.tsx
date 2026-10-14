import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft01Icon,
  BookOpen01Icon,
  File01Icon,
  Link01Icon,
} from "@hugeicons/core-free-icons";
import { and, asc, eq } from "drizzle-orm";
import { allProviders, parseKnowledgeBackend } from "@voxai/core";
import { getDb, listCredentials, schema } from "@voxai/db";
import {
  ButtonLink,
  Callout,
  Card,
  EmptyState,
  ExternalLink,
  Heading,
  Icon,
  PageBody,
  PageHeader,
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
  VisuallyHidden,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../../lib/session";
import {
  countSources,
  knowledgeBasePresentation,
  knowledgeBaseState,
  presentIngestStatus,
} from "../../../../lib/knowledge-status";
import { AddSourceForm } from "../../../../components/AddSourceForm";
import { AdvancedIndexingSection } from "../../../../components/AdvancedIndexingSection";
import { DeleteSourceButton } from "../../../../components/DeleteSourceButton";
import {
  EmbeddingSettingsForm,
  type EmbeddingCredentialOption,
} from "../../../../components/EmbeddingSettingsForm";
import { KnowledgeSearchNotice } from "../../../../components/KnowledgeSearchNotice";
import {
  canAuthenticateEmbeddings,
  isBackendConnected,
  knowledgeBackendName,
  usesEmbeddingSettings,
} from "../../../../lib/knowledge-backends";

export const metadata: Metadata = { title: "Knowledge base" };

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
      errorMessage: schema.knowledgeBase.errorMessage,
      backend: schema.knowledgeBase.backend,
      backendSettings: schema.knowledgeBase.backendSettings,
      embeddingBaseUrl: schema.knowledgeBase.embeddingBaseUrl,
      embeddingModel: schema.knowledgeBase.embeddingModel,
      embeddingDimensions: schema.knowledgeBase.embeddingDimensions,
      embeddingCredentialProvider: schema.knowledgeBase.embeddingCredentialProvider,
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
      status: schema.knowledgeSource.status,
      errorMessage: schema.knowledgeSource.errorMessage,
      chunkCount: schema.knowledgeSource.chunkCount,
    })
    .from(schema.knowledgeSource)
    .where(eq(schema.knowledgeSource.knowledgeBaseId, knowledgeBaseId))
    .orderBy(asc(schema.knowledgeSource.createdAt));

  const counts = countSources(sources.map((source) => source.status));
  const state = knowledgeBaseState(counts);
  const presentation = knowledgeBasePresentation[state];
  const mayAdminister = canAdminister(workspace.role);

  // A row that does not parse is shown as an error, not thrown: the rest of the page is
  // still worth reading, and the base cannot take sources until it is recreated.
  const backend = parseKnowledgeBackend(base);
  const showsEmbeddingSettings =
    mayAdminister && backend.ok && usesEmbeddingSettings(backend.value);

  // Provider ids only, no secrets. Read for anyone looking at a hosted base, so the page
  // can say its store is disconnected, and for an admin shown the embedding form.
  const needsConnectedProviders =
    showsEmbeddingSettings || (backend.ok && backend.value.provider !== "builtin");
  const connected = new Set<string>(
    needsConnectedProviders
      ? (await listCredentials({ workspaceId: workspace.id })).map((summary) => summary.provider)
      : [],
  );
  const disconnectedStoreName =
    backend.ok && !isBackendConnected(backend.value, connected)
      ? knowledgeBackendName(backend.value)
      : null;
  const canAddSources = mayAdminister && backend.ok && disconnectedStoreName === null;
  // Removing a source also deletes its remote copy, which needs the store's key. Without
  // it the removal job fails and the copy outlives the row.
  const canRemoveSources = mayAdminister && disconnectedStoreName === null;

  const emptyDescription = !backend.ok
    ? "Pages cannot be added to this base. Recreate it with valid storage settings."
    : disconnectedStoreName !== null
      ? "Pages cannot be added until the store is reconnected."
      : mayAdminister
        ? "Add a page below. Agents will be able to look things up in it."
        : "An admin can add a page. Agents will be able to look things up in it.";

  // Only read for an admin shown the form, and only a built-in base has one.
  const credentialOptions: EmbeddingCredentialOption[] = [];
  if (showsEmbeddingSettings) {
    const named = new Map<string, string>();
    for (const provider of allProviders) {
      if (
        connected.has(provider.id) &&
        !named.has(provider.id) &&
        canAuthenticateEmbeddings(provider)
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

  const totalPassages = sources.reduce((sum, source) => sum + source.chunkCount, 0);
  const showsError = state === "failed" || state === "partial";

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

        <Stack gap="sm">
          <PageHeader
            eyebrow="Knowledge base"
            title={base.name}
            description={base.description ?? presentation.meaning}
            actions={
              // Unreadable settings outrank the source-derived state: "Empty" or "Ready"
              // would read as a base that works.
              backend.ok ? (
                <Status tone={presentation.tone}>{presentation.label}</Status>
              ) : (
                <Status tone="danger">Settings invalid</Status>
              )
            }
          />

          {backend.ok ? (
            <Row gap="sm" align="baseline">
              <Text size="sm" tone="muted">
                Stored in {knowledgeBackendName(backend.value)}
              </Text>
              {backend.value.provider === "cloudflare-ai-search" ? (
                <Text size="sm" tone="subtle" mono>
                  Instance {backend.value.instance} · Namespace {backend.value.namespace}
                </Text>
              ) : null}
            </Row>
          ) : null}
        </Stack>
      </Stack>

      <KnowledgeSearchNotice />

      {backend.ok ? null : (
        <Callout tone="danger" title="Storage settings are invalid">
          {backend.error.message}
        </Callout>
      )}

      {disconnectedStoreName === null ? null : (
        <Callout tone="warning" title={`${disconnectedStoreName} is disconnected`}>
          Reconnect it on the{" "}
          <TextLink as={Link} href="/connections" variant="inline" tone="accent">
            Connections page
          </TextLink>{" "}
          to add or remove pages.
        </Callout>
      )}

      {showsError && base.errorMessage !== null ? (
        <Callout tone="danger" title="The last indexing run failed">
          {base.errorMessage}
        </Callout>
      ) : null}

      <Card>
        <Row gap="lg" align="stretch" className="grid grid-cols-3">
          <StatTile label="Sources" value={String(sources.length)} />
          <StatTile label="Passages" value={totalPassages.toLocaleString("en-US")} />
          <StatTile label="Failed" value={String(counts.failed)} />
        </Row>
      </Card>

      <Card padding="none">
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
              description={emptyDescription}
            />
          ) : (
            <Table caption="Sources in this knowledge base, oldest first">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Source</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell align="end">Passages</TableHeaderCell>
                  {canRemoveSources ? (
                    <TableHeaderCell align="end">
                      <VisuallyHidden>Actions</VisuallyHidden>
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
                          <Icon icon={source.kind === "url" ? Link01Icon : File01Icon} size="sm" />
                          {source.kind === "url" ? (
                            <ExternalLink href={source.origin}>{source.origin}</ExternalLink>
                          ) : (
                            <Text size="sm" className="wrap-anywhere">
                              {source.origin}
                            </Text>
                          )}
                        </Row>
                      </TableCell>

                      <TableCell>
                        <Stack gap="xs">
                          <Status tone={sourcePresentation.tone} size="sm">
                            {sourcePresentation.label}
                          </Status>
                          {source.status === "failed" && source.errorMessage !== null ? (
                            // The worker writes this message for the customer.
                            <Text size="xs" tone="danger">
                              {source.errorMessage}
                            </Text>
                          ) : null}
                        </Stack>
                      </TableCell>

                      <TableCell align="end" nowrap>
                        <Text
                          as="span"
                          size="sm"
                          mono
                          tone={source.chunkCount === 0 ? "subtle" : "default"}
                        >
                          {source.chunkCount === 0
                            ? "—"
                            : source.chunkCount.toLocaleString("en-US")}
                        </Text>
                      </TableCell>

                      {canRemoveSources ? (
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

      {canAddSources ? (
        <Card>
          <Stack gap="md">
            <Heading level={2} size="sm">
              Add a source
            </Heading>
            <AddSourceForm knowledgeBaseId={base.id} />
          </Stack>
        </Card>
      ) : null}

      {showsEmbeddingSettings ? (
        <AdvancedIndexingSection>
          <EmbeddingSettingsForm
            knowledgeBaseId={base.id}
            baseUrl={base.embeddingBaseUrl}
            model={base.embeddingModel}
            dimensions={base.embeddingDimensions}
            credentialProvider={base.embeddingCredentialProvider}
            credentialOptions={credentialOptions}
          />
        </AdvancedIndexingSection>
      ) : null}
    </PageBody>
  );
}
