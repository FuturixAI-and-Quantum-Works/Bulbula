import type { Metadata } from "next";
import Link from "next/link";
import { Alert02Icon, ArrowRight01Icon, BookOpen01Icon } from "@hugeicons/core-free-icons";
import { count, desc, eq, sql } from "drizzle-orm";
import { parseKnowledgeBackend } from "@voxai/core";
import { getDb, listCredentials, schema } from "@voxai/db";
import {
  Badge,
  Card,
  EmptyState,
  Grid,
  Icon,
  IconLink,
  NumberedSteps,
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
  TextLink,
} from "@voxai/ui";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { formatBytes } from "../../../lib/format-bytes";
import { formatCount } from "../../../lib/format";
import type { SourceCounts } from "../../../lib/knowledge-status";
import { getAgentsByKnowledgeBase } from "../../../lib/knowledge-usage";
import { CreateKnowledgeBaseDialog } from "../../../components/CreateKnowledgeBaseDialog";
import { KnowledgeIndexing } from "../../../components/KnowledgeIndexing";
import { KnowledgeSearchNotice } from "../../../components/KnowledgeSearchNotice";
import { knowledgeBackendName, knowledgeBackendOptions } from "../../../lib/knowledge-backends";

export const metadata: Metadata = { title: "Knowledge base" };

const plural = (value: number, noun: string): string =>
  `${formatCount(value)} ${noun}${value === 1 ? "" : "s"}`;

/** The line under a document count: how much of it agents can search. */
function passageLine(counts: SourceCounts, passages: number): string {
  const documents = counts.ready + counts.waiting + counts.failed;
  if (documents === 0) return "No documents yet";
  if (passages === 0) return "Not indexed yet";
  return counts.waiting > 0 ? `${plural(passages, "passage")} so far` : plural(passages, "passage");
}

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
      sizeBytes: sql<number>`coalesce(sum(${schema.knowledgeSource.byteSize}), 0)::float8`,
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

  const agentsByBase = await getAgentsByKnowledgeBase(workspace.id);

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

  const rows = bases.map((base) => {
    const counts: SourceCounts = {
      ready: base.readyCount,
      failed: base.failedCount,
      waiting: base.sourceCount - base.readyCount - base.failedCount,
    };
    return { base, counts };
  });

  const documentTotal = bases.reduce((sum, base) => sum + base.sourceCount, 0);
  const passageTotal = bases.reduce((sum, base) => sum + base.passageCount, 0);
  const failedTotal = bases.reduce((sum, base) => sum + base.failedCount, 0);

  return (
    <PageBody>
      <PageHeader
        title="Knowledge base"
        description="Pages and files your agents can look things up in."
        actions={createDialog}
      />

      {bases.length === 0 ? null : (
        <Grid columns="xs" gap="lg">
          <Card padding="md">
            <StatTile label="Knowledge bases" value={formatCount(bases.length)} />
          </Card>
          <Card padding="md">
            <StatTile label="Documents" value={formatCount(documentTotal)} />
          </Card>
          <Card padding="md">
            <StatTile label="Passages" value={formatCount(passageTotal)} />
          </Card>
          <Card padding="md" tone={failedTotal > 0 ? "attention" : "default"}>
            <StatTile
              label="Need attention"
              value={formatCount(failedTotal)}
              {...(failedTotal > 0
                ? {
                    adornment: (
                      <Badge tone="warning" startIcon={<Icon icon={Alert02Icon} />}>
                        {failedTotal} failed to index
                      </Badge>
                    ),
                  }
                : { detail: "Nothing failed to index" })}
            />
          </Card>
        </Grid>
      )}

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
        <Table caption="Knowledge bases in this workspace">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Documents</TableHeaderCell>
              <TableHeaderCell>Size</TableHeaderCell>
              <TableHeaderCell>Agents using it</TableHeaderCell>
              <TableHeaderCell>Indexing</TableHeaderCell>
              <TableHeaderCell labelHidden align="end">
                Open
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map(({ base, counts }) => {
              const backend = parseKnowledgeBackend(base);
              const agents = agentsByBase.get(base.id) ?? [];
              return (
                <TableRow key={base.id}>
                  <TableCell>
                    <Stack gap="xs" align="start">
                      <TextLink as={Link} href={`/knowledge/${base.id}`}>
                        <Text as="span" size="sm" weight="medium" tone="inherit">
                          {base.name}
                        </Text>
                      </TextLink>
                      {base.description === null ? null : (
                        <Text size="xs" tone="subtle" clamp={2}>
                          {base.description}
                        </Text>
                      )}
                      {/* The built-in store is the default and needs no label on every row. */}
                      {backend.ok ? (
                        backend.value.provider === "builtin" ? null : (
                          <Text size="xs" tone="subtle">
                            Stored in {knowledgeBackendName(backend.value)}
                          </Text>
                        )
                      ) : (
                        <Text size="xs" tone="danger">
                          Storage settings are invalid
                        </Text>
                      )}
                    </Stack>
                  </TableCell>

                  <TableCell nowrap>
                    <Stack gap="xs">
                      <Text size="data" mono>
                        {formatCount(base.sourceCount)}
                      </Text>
                      <Text size="xs" tone="subtle">
                        {passageLine(counts, base.passageCount)}
                      </Text>
                    </Stack>
                  </TableCell>

                  <TableCell nowrap>
                    <Text size="data" mono tone={base.sourceCount === 0 ? "subtle" : "default"}>
                      {base.sourceCount === 0 ? "–" : formatBytes(base.sizeBytes)}
                    </Text>
                  </TableCell>

                  <TableCell>
                    {agents.length === 0 ? (
                      <Text size="xs" tone="subtle">
                        No agent uses it yet
                      </Text>
                    ) : (
                      <Row gap="xs">
                        {agents.map((agent) => (
                          <Badge key={agent.id}>{agent.name}</Badge>
                        ))}
                      </Row>
                    )}
                  </TableCell>

                  <TableCell>
                    <KnowledgeIndexing
                      baseId={base.id}
                      counts={counts}
                      errorMessage={base.errorMessage}
                    />
                  </TableCell>

                  <TableCell align="end">
                    <IconLink
                      as={Link}
                      href={`/knowledge/${base.id}`}
                      variant="ghost"
                      size="sm"
                      label={`Open ${base.name}`}
                      icon={<Icon icon={ArrowRight01Icon} size="md" />}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </PageBody>
  );
}
