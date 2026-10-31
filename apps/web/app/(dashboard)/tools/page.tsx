import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Add01Icon, AlertCircleIcon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { and, asc, eq, isNull } from "drizzle-orm";
import { agentConfigSchema, mcpDirectory, searchProviders } from "@voxai/core";
import { getDb, listCredentials, listHttpTools, listMcpServers, schema } from "@voxai/db";
import { ButtonLink, Callout, Icon, PageBody, PageHeader, Row } from "@voxai/ui";
import { McpServerCard } from "../../../components/McpServerCard";
import { ToolsTable, type UsedBy } from "../../../components/ToolsTable";
import { relativeTime } from "../../../lib/format-time";
import { MCP_SIGN_IN_COOKIE, parseMcpSignInOutcome } from "../../../lib/mcp-sign-in-outcome";
import { normalizeSearchParams } from "../../../lib/queries/calls";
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

/** What the app directory says an agent can do with an app, matched by name, or null. */
function directorySummary(name: string): string | null {
  return (
    mcpDirectory.find((entry) => entry.name.toLowerCase() === name.toLowerCase())?.description ??
    null
  );
}

/** The host of a custom tool's URL, which may hold `{placeholders}` that are not valid in one. */
function hostOf(url: string): string {
  const plain = url.replace(/\{[^}]*\}/g, "x");
  return URL.canParse(plain) ? new URL(plain).host : url;
}

/**
 * What agents can reach beyond their own prompt: the workspace's apps, its custom tools,
 * and web search.
 *
 * All three are set up here once and turned on per agent in the agent's Tools tab, the same
 * split as providers on Connections: the workspace holds the keys, each agent chooses
 * what it uses. The table lists them; an app opens in the card beside it.
 */
export default async function ToolsPage({ searchParams }: PageProps<"/tools">) {
  const { workspace } = await requireWorkspace("/tools");
  const canManage = canAdminister(workspace.role);
  const params = normalizeSearchParams(await searchParams);

  const [customTools, servers, credentials, liveAgents] = await Promise.all([
    listHttpTools({ workspaceId: workspace.id }),
    listMcpServers({ workspaceId: workspace.id }),
    listCredentials({ workspaceId: workspace.id }),
    // Every live agent's name and config, to say which use web search, each tool and each app.
    getDb()
      .select({ id: schema.agent.id, name: schema.agent.name, config: schema.agentVersion.config })
      .from(schema.agent)
      .innerJoin(
        schema.agentVersion,
        and(
          eq(schema.agentVersion.agentId, schema.agent.id),
          eq(schema.agentVersion.version, schema.agent.currentVersion),
        ),
      )
      .where(and(eq(schema.agent.workspaceId, workspace.id), isNull(schema.agent.archivedAt)))
      .orderBy(asc(schema.agent.name)),
  ]);

  // Parsed, so a version saved before these fields existed reads as using none of them.
  const agents = liveAgents.flatMap((row) => {
    const parsed = agentConfigSchema.safeParse(row.config);
    return parsed.success ? [{ id: row.id, name: row.name, config: parsed.data }] : [];
  });
  const usersOf = (uses: (config: (typeof agents)[number]["config"]) => boolean): UsedBy[] =>
    agents.filter((agent) => uses(agent.config)).map(({ id, name }) => ({ id, name }));

  const connectedSearch = searchProviders.find((provider) =>
    credentials.some((credential) => credential.provider === provider.id),
  );

  // How the last OAuth sign-in ended, left by the callback route for a minute.
  const signIn = parseMcpSignInOutcome((await cookies()).get(MCP_SIGN_IN_COOKIE)?.value);

  // The app in the card beside the table: the one asked for, else the first that is not
  // working since that is the one to look at, else the first.
  const selected =
    servers.find((server) => server.id === params["app"]) ??
    servers.find((server) => server.lastErrorMessage !== null) ??
    servers[0];

  const table = (
    <ToolsTable
      canManage={canManage}
      selectedAppId={selected?.id ?? null}
      apps={servers.map((server) => ({
        id: server.id,
        name: server.name,
        summary:
          directorySummary(server.name) ??
          (server.tools.length === 1 ? "1 tool" : `${server.tools.length} tools`),
        usedBy: usersOf((config) => config.mcpServerIds.includes(server.id)),
        lastErrorMessage: server.lastErrorMessage,
      }))}
      customTools={customTools.map((tool) => ({
        id: tool.id,
        name: tool.definition.name,
        description: tool.definition.description,
        request: `${tool.definition.http.method} ${hostOf(tool.definition.http.url)} · ${
          tool.secretDisplayHint === null ? "no secret" : `secret ${tool.secretDisplayHint}`
        }`,
        usedBy: usersOf((config) => config.toolIds.includes(tool.id)),
      }))}
      webSearch={{
        providerName: connectedSearch?.name ?? null,
        usedBy: usersOf((config) => config.webSearch),
      }}
    />
  );

  return (
    <PageBody>
      <PageHeader
        title="Tools and apps"
        description="What your agents can look up or do during a call. Connect apps and build tools here, then choose which ones each agent uses."
        actions={
          canManage ? (
            <ButtonLink
              as={Link}
              href="/tools/new"
              variant="primary"
              startIcon={<Icon icon={Add01Icon} />}
            >
              Add tool
            </ButtonLink>
          ) : undefined
        }
      />

      {signIn === null ? null : signIn.ok ? (
        <Callout
          tone="success"
          title={`${signIn.name} connected`}
          icon={<Icon icon={CheckmarkCircle02Icon} size="sm" />}
        >
          {signIn.toolCount === 1 ? "It offers 1 tool." : `It offers ${signIn.toolCount} tools.`}{" "}
          Turn it on for an agent in the agent&apos;s Tools tab.
        </Callout>
      ) : (
        <Callout
          tone="danger"
          title="Not connected"
          icon={<Icon icon={AlertCircleIcon} size="sm" />}
        >
          {signIn.message}
        </Callout>
      )}

      {selected === undefined ? (
        table
      ) : (
        <Row gap="xl" align="start" className="grid grid-cols-1 xl:grid-cols-[2fr_1fr]">
          {table}
          <McpServerCard
            // Keyed, so choosing another app starts its card fresh rather than carrying a
            // half-finished confirmation over from the last one.
            key={selected.id}
            id={selected.id}
            name={selected.name}
            url={withoutQuery(selected.url)}
            authKind={selected.authKind}
            authDisplayHint={selected.authDisplayHint}
            tools={selected.tools}
            refreshedLabel={
              selected.toolsRefreshedAt === null ? null : relativeTime(selected.toolsRefreshedAt)
            }
            lastErrorMessage={selected.lastErrorMessage}
            summary={directorySummary(selected.name)}
            usedBy={usersOf((config) => config.mcpServerIds.includes(selected.id))}
            canManage={canManage}
          />
        </Row>
      )}
    </PageBody>
  );
}
