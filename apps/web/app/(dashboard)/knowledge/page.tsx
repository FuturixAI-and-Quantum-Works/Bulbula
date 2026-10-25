import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen01Icon } from "@hugeicons/core-free-icons";
import { count, desc, eq, sql } from "drizzle-orm";
import { parseKnowledgeBackend } from "@voxai/core";
import { getDb, listCredentials, schema } from "@voxai/db";
import {
  Card,
  EmptyState,
  Heading,
  Icon,
  NumberedSteps,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Status,
  Text,
  TextLink,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import {
  knowledgeBasePresentation,
  knowledgeBaseState,
  summarizeKnowledgeBase,
} from "../../../lib/knowledge-status";
import { CreateKnowledgeBaseDialog } from "../../../components/CreateKnowledgeBaseDialog";
import { KnowledgeSearchNotice } from "../../../components/KnowledgeSearchNotice";
import { knowledgeBackendName, knowledgeBackendOptions } from "../../../lib/knowledge-backends";

export const metadata: Metadata = { title: "Knowledge" };

export default async function KnowledgePage() {
  const { workspace } = await requireWorkspace("/knowledge");

  const db = getDb();

  // Each base's state comes from its sources' counts, not `knowledge_base.status`: that
  // column is a rollup the worker maintains and it goes stale.
  const bases = await db
    .select({
      id: schema.knowledgeBase.id,
      name: schema.knowledgeBase.name,
      description: schema.knowledgeBase.description,
      errorMessage: schema.knowledgeBase.errorMessage,
      backend: schema.knowledgeBase.backend,
      backendSettings: schema.knowledgeBase.backendSettings,
      sourceCount: count(schema.knowledgeSource.id),
      readyCount: sql<number>`count(${schema.knowledgeSource.id}) filter (where ${schema.knowledgeSource.status} = 'ready')::int`,
      failedCount: sql<number>`count(${schema.knowledgeSource.id}) filter (where ${schema.knowledgeSource.status} = 'failed')::int`,
      passageCount: sql<number>`coalesce(sum(${schema.knowledgeSource.chunkCount}), 0)::int`,
    })
    .from(schema.knowledgeBase)
    // Left join, so a base with no sources still appears. Every new base is one.
    .leftJoin(
      schema.knowledgeSource,
      eq(schema.knowledgeSource.knowledgeBaseId, schema.knowledgeBase.id),
    )
    .where(eq(schema.knowledgeBase.workspaceId, workspace.id))
    .groupBy(schema.knowledgeBase.id)
    .orderBy(desc(schema.knowledgeBase.updatedAt));

  const mayAdminister = canAdminister(workspace.role);

  // Only read for an admin, who is the only one shown the dialog.
  const createDialog = mayAdminister ? (
    <CreateKnowledgeBaseDialog
      backendOptions={knowledgeBackendOptions(
        new Set(
          (await listCredentials({ workspaceId: workspace.id })).map((summary) => summary.provider),
        ),
      )}
    />
  ) : undefined;

  return (
    <PageBody>
      <PageHeader
        title="Knowledge"
        description="Pages and files your agents will be able to look things up in."
        actions={createDialog}
      />

      <KnowledgeSearchNotice />

      {bases.length === 0 ? (
        <Card padding="none">
          <Stack gap="lg" className="p-8">
            <EmptyState
              compact
              icon={<Icon icon={BookOpen01Icon} size="display" />}
              title="Teach your agents about your business"
              description="Give them your pricing, policies or product pages, and they answer callers from those instead of guessing."
              action={createDialog}
            />
            <NumberedSteps
              steps={[
                {
                  title: "Create a knowledge base",
                  description: "One per topic, such as pricing or returns.",
                },
                {
                  title: "Add pages or files",
                  description: "Paste a web address or upload a document.",
                },
                {
                  title: "Turn it on for an agent",
                  description: "In the agent's Tools and apps.",
                },
              ]}
            />
          </Stack>
        </Card>
      ) : (
        <Stack gap="md">
          {bases.map((base) => {
            const counts = {
              ready: base.readyCount,
              failed: base.failedCount,
              waiting: base.sourceCount - base.readyCount - base.failedCount,
            };
            const state = knowledgeBaseState(counts);
            const presentation = knowledgeBasePresentation[state];
            const showsError = state === "failed" || state === "partial";
            const backend = parseKnowledgeBackend(base);

            return (
              <Card key={base.id}>
                <Stack gap="sm">
                  <Row gap="md" align="center" justify="between">
                    <Heading level={2} size="sm" className="min-w-0">
                      <TextLink as={Link} href={`/knowledge/${base.id}`}>
                        {base.name}
                      </TextLink>
                    </Heading>
                    <Status tone={presentation.tone}>{presentation.label}</Status>
                  </Row>

                  {base.description === null ? null : (
                    <Text size="sm" tone="muted" clamp={2}>
                      {base.description}
                    </Text>
                  )}

                  <Row gap="md" align="baseline">
                    <Text size="sm" tone="muted" mono>
                      {summarizeKnowledgeBase(counts, base.passageCount)}
                    </Text>
                    {/* The built-in store is the default and needs no label on every card. */}
                    {backend.ok ? (
                      backend.value.provider === "builtin" ? null : (
                        <Text size="sm" tone="muted">
                          Stored in {knowledgeBackendName(backend.value)}
                        </Text>
                      )
                    ) : (
                      <Text size="sm" tone="danger">
                        Storage settings are invalid
                      </Text>
                    )}
                  </Row>

                  {showsError && base.errorMessage !== null ? (
                    <Text size="sm" tone="danger">
                      {base.errorMessage}
                    </Text>
                  ) : null}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}
    </PageBody>
  );
}
