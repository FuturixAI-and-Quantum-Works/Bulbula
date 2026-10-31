import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Add01Icon, WebhookIcon, WrenchIcon } from "@hugeicons/core-free-icons";
import { and, eq, isNull } from "drizzle-orm";
import { agentConfigSchema, searchProviders } from "@voxai/core";
import { getDb, listCredentials, listHttpTools, listMcpServers, schema } from "@voxai/db";
import {
  ActionTile,
  ButtonLink,
  Callout,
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
  TextLink,
} from "@voxai/ui";
import { AddMcpServerDialog } from "../../../components/AddMcpServerDialog";
import { McpServerCard } from "../../../components/McpServerCard";
import { relativeTime } from "../../../lib/format-time";
import { mcpRedirectUri } from "../../../lib/mcp-oauth";
import { MCP_SIGN_IN_COOKIE, parseMcpSignInOutcome } from "../../../lib/mcp-sign-in-outcome";
import { canAdminister, requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Tools and apps" };

/**
 * A server's URL without its query string, as the page shows it. Some servers (Zoho)
 * carry their key in the query, and the page is seen by every member, not only admins.
 */
function withoutQuery(url: string): string {
  if (!URL.canParse(url)) return url;
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

/**
 * What agents can reach beyond their own prompt: custom tools, web search, and the
 * workspace's MCP servers.
 *
 * Both are set up here once and turned on per agent in the agent's Tools and apps card, the same
 * split as providers on Connections: the workspace holds the keys, each agent chooses
 * what it uses.
 */
export default async function ToolsPage() {
  const { workspace } = await requireWorkspace("/tools");
  const canManage = canAdminister(workspace.role);

  const [customTools, servers, credentials, liveConfigs] = await Promise.all([
    listHttpTools({ workspaceId: workspace.id }),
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

  // How the last OAuth sign-in ended, left by the callback route for a minute.
  const signIn = parseMcpSignInOutcome((await cookies()).get(MCP_SIGN_IN_COOKIE)?.value);

  const addDialog = canManage ? <AddMcpServerDialog redirectUri={mcpRedirectUri()} /> : undefined;
  const newToolLink = canManage ? (
    <ButtonLink as={Link} href="/tools/new" variant="primary" startIcon={<Icon icon={Add01Icon} />}>
      New tool
    </ButtonLink>
  ) : undefined;

  return (
    <PageBody>
      <PageHeader
        title="Tools and apps"
        description="What your agents can look up or do during a call. Connect apps and build tools here, then choose which ones each agent uses."
      />

      {/*
        Each way to add something, as a tile, after the ElevenLabs Tools page: a
        custom tool and an app are different things to set up, and seeing both at
        once says so better than one "Add" button.
      */}
      {canManage ? (
        <Row gap="sm">
          <ActionTile
            as={Link}
            href="/tools/new"
            icon={<Icon icon={WebhookIcon} size="md" />}
            label="Add custom tool"
          />
          <AddMcpServerDialog redirectUri={mcpRedirectUri()} triggerVariant="tile" />
        </Row>
      ) : null}

      <Stack gap="xl">
        <Stack gap="md">
          <Heading level={2} size="md">
            Custom tools
          </Heading>
          {customTools.length === 0 ? (
            <Card padding="none">
              <EmptyState
                icon={<Icon icon={WrenchIcon} size="display" />}
                title="No custom tools yet"
                description="Make one for anything your own systems can do during a call: book an appointment, look up an order, create a lead. Each agent chooses which tools it uses."
                action={newToolLink}
              />
            </Card>
          ) : (
            <Stack gap="md">
              {customTools.map((tool) => {
                const agentCount = configs.filter((config) =>
                  config.toolIds.includes(tool.id),
                ).length;
                const host = URL.canParse(tool.definition.http.url.replace(/\{[^}]*\}/g, "x"))
                  ? new URL(tool.definition.http.url.replace(/\{[^}]*\}/g, "x")).host
                  : tool.definition.http.url;
                return (
                  <Card key={tool.id}>
                    <Stack gap="xs">
                      <Row gap="md" align="center" justify="between">
                        <Heading level={3} size="sm" className="min-w-0">
                          <TextLink as={Link} href={`/tools/custom/${tool.id}`}>
                            {tool.definition.name}
                          </TextLink>
                        </Heading>
                        <Text size="xs" tone="muted" mono>
                          {tool.definition.http.method} {host}
                        </Text>
                      </Row>
                      <Text size="sm" tone="muted" clamp={2}>
                        {tool.definition.description}
                      </Text>
                      <Text size="xs" tone="subtle">
                        {agentCount === 0
                          ? "Not used by any agent yet"
                          : agentCount === 1
                            ? "Used by 1 agent"
                            : `Used by ${agentCount} agents`}
                        {tool.secretDisplayHint === null
                          ? ""
                          : ` · secret ${tool.secretDisplayHint}`}
                      </Text>
                    </Stack>
                  </Card>
                );
              })}
            </Stack>
          )}
        </Stack>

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
          <Row gap="md" align="center" justify="between">
            <Heading level={2} size="md">
              Apps
            </Heading>
            {servers.length === 0 ? null : addDialog}
          </Row>
          {signIn === null ? null : signIn.ok ? (
            <Callout tone="success" title={`${signIn.name} connected`}>
              {signIn.toolCount === 1
                ? "It offers 1 tool."
                : `It offers ${signIn.toolCount} tools.`}{" "}
              Turn it on for an agent under Tools and apps.
            </Callout>
          ) : (
            <Callout tone="danger" title="Not connected">
              {signIn.message}
            </Callout>
          )}
          {servers.length === 0 ? (
            <Card padding="none">
              <EmptyState
                icon={<Icon icon={WrenchIcon} size="display" />}
                title="No apps connected yet"
                description="Connect HubSpot, Notion, Linear and others, or any MCP server by its address. Agents you turn an app on for can use its tools during a call."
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
                  url={withoutQuery(server.url)}
                  authKind={server.authKind}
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
