import type { Metadata } from "next";
import Link from "next/link";
import { WrenchIcon } from "@hugeicons/core-free-icons";
import { and, eq, isNull } from "drizzle-orm";
import { agentConfigSchema, searchProviders } from "@voxai/core";
import { getDb, listCredentials, listMcpServers, schema } from "@voxai/db";
import {
  ButtonLink,
  Card,
  EmptyState,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Status,
  Text,
} from "@voxai/ui";
import { AddMcpServerDialog } from "../../../components/AddMcpServerDialog";
import { McpServerCard } from "../../../components/McpServerCard";
import { relativeTime } from "../../../lib/format-time";
import { canAdminister, requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Tools" };

/**
 * What agents can reach beyond their own prompt: web search, and the workspace's MCP
 * servers.
 *
 * Both are set up here once and turned on per agent in the agent's Tools tab, the same
 * split as providers on Connections: the workspace holds the keys, each agent chooses
 * what it uses.
 */
export default async function ToolsPage() {
  const { workspace } = await requireWorkspace("/tools");
  const canManage = canAdminister(workspace.role);

  const [servers, credentials, liveConfigs] = await Promise.all([
    listMcpServers({ workspaceId: workspace.id }),
    listCredentials({ workspaceId: workspace.id }),
    // Every live agent's config, to count which use web search and each server.
    getDb()
      .select({ config: schema.agentVersion.config })
      .from(schema.agent)
      .innerJoin(
        schema.agentVersion,
        and(
          eq(schema.agentVersion.agentId, schema.agent.id),
          eq(schema.agentVersion.version, schema.agent.currentVersion),
        ),
      )
      .where(and(eq(schema.agent.workspaceId, workspace.id), isNull(schema.agent.archivedAt))),
  ]);

  // Parsed, so a version saved before these fields existed reads as using neither.
  const configs = liveConfigs.flatMap((row) => {
    const parsed = agentConfigSchema.safeParse(row.config);
    return parsed.success ? [parsed.data] : [];
  });
  const searchAgentCount = configs.filter((config) => config.webSearch).length;

  const connectedSearch = searchProviders.find((provider) =>
    credentials.some((credential) => credential.provider === provider.id),
  );

  const addDialog = canManage ? <AddMcpServerDialog /> : undefined;

  return (
    <PageBody>
      <PageHeader
        title="Tools"
        description="What your agents can look up or do during a call. Set them up here, then turn them on for each agent in its Tools tab."
        actions={addDialog}
      />

      <Stack gap="xl">
        <Stack gap="md">
          <Heading level={2} size="md">
            Web search
          </Heading>
          <Card>
            <Stack gap="sm">
              <Row gap="md" align="center" justify="between">
                <Text size="sm" weight="medium">
                  {connectedSearch === undefined
                    ? "No search provider connected"
                    : `Searching with ${connectedSearch.name}`}
                </Text>
                {connectedSearch === undefined ? (
                  <Status tone="neutral">Not connected</Status>
                ) : (
                  <Status tone="success">Connected</Status>
                )}
              </Row>
              <Text size="sm" tone="muted">
                {connectedSearch === undefined
                  ? "Connect Exa to let agents look up current facts, such as news, prices or opening hours, while they talk."
                  : searchAgentCount === 0
                    ? "No agent has web search turned on yet."
                    : searchAgentCount === 1
                      ? "1 agent has web search turned on."
                      : `${searchAgentCount} agents have web search turned on.`}
              </Text>
              {connectedSearch === undefined ? (
                <Row>
                  <ButtonLink as={Link} href="/connections" variant="secondary" size="sm">
                    Connect Exa
                  </ButtonLink>
                </Row>
              ) : null}
            </Stack>
          </Card>
        </Stack>

        <Stack gap="md">
          <Heading level={2} size="md">
            MCP servers
          </Heading>
          {servers.length === 0 ? (
            <Card padding="none">
              <EmptyState
                icon={<Icon icon={WrenchIcon} size="display" />}
                title="No MCP servers yet"
                description="Connect a server, such as your CRM's or calendar's, and agents you turn it on for can use its tools during a call."
                action={addDialog}
              />
            </Card>
          ) : (
            <Stack gap="md">
              {servers.map((server) => (
                <McpServerCard
                  key={server.id}
                  id={server.id}
                  name={server.name}
                  url={server.url}
                  authDisplayHint={server.authDisplayHint}
                  tools={server.tools}
                  refreshedLabel={
                    server.toolsRefreshedAt === null ? null : relativeTime(server.toolsRefreshedAt)
                  }
                  lastErrorMessage={server.lastErrorMessage}
                  agentCount={
                    configs.filter((config) => config.mcpServerIds.includes(server.id)).length
                  }
                  canManage={canManage}
                />
              ))}
            </Stack>
          )}
        </Stack>
      </Stack>
    </PageBody>
  );
}
