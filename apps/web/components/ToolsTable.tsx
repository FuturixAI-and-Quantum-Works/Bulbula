import Link from "next/link";
import {
  AlertCircleIcon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Globe02Icon,
  MinusSignIcon,
  WebhookIcon,
} from "@hugeicons/core-free-icons";
import {
  Badge,
  Icon,
  IconTile,
  Row,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TableSectionRow,
  Text,
  TextLink,
} from "@voxai/ui";

/**
 * Everything an agent can use beyond its prompt, in one table: the apps connected to the
 * workspace, the custom tools it has built, and web search.
 *
 * One table with a heading row for each group rather than three, so the columns line up
 * from the first row to the last and a screen reader counts one table. Each row says what
 * the thing is, which agents use it, and whether it is working. An app opens its details in
 * the card beside the table; a custom tool opens its own page.
 */

/** An agent that uses something, as the table names it. */
export type UsedBy = { readonly id: string; readonly name: string };

export type AppRow = {
  readonly id: string;
  readonly name: string;
  /** What an agent can do with it, in a few words, or the count of its tools. */
  readonly summary: string;
  readonly usedBy: readonly UsedBy[];
  /** The server's last error, or null when the last connection worked. */
  readonly lastErrorMessage: string | null;
};

export type CustomToolRow = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** "POST api.example.com", then the secret's masked tail or that it has none. */
  readonly request: string;
  readonly usedBy: readonly UsedBy[];
};

export type WebSearchRow = {
  /** The connected provider's name, or null when none is connected. */
  readonly providerName: string | null;
  readonly usedBy: readonly UsedBy[];
};

export type ToolsTableProps = {
  apps: readonly AppRow[];
  customTools: readonly CustomToolRow[];
  webSearch: WebSearchRow;
  /** The app open in the card beside the table. */
  selectedAppId: string | null;
  /** Whether the person may add tools, which decides whether the group actions show. */
  canManage: boolean;
};

const COLUMNS = 4;

/** The agents that use a tool: the first by name, then how many more. */
function UsedByCell({ agents }: { agents: readonly UsedBy[] }) {
  const [first, ...rest] = agents;
  if (first === undefined) {
    return (
      <Text size="sm" tone="subtle">
        No agent yet
      </Text>
    );
  }
  return (
    <Stack gap="none" className="min-w-0">
      <Text size="sm" truncate>
        {first.name}
      </Text>
      {rest.length === 0 ? null : (
        <Text size="xs" tone="subtle">
          and {rest.length} more
        </Text>
      )}
    </Stack>
  );
}

function ChevronCell() {
  return (
    <TableCell align="end">
      <Text as="span" tone="subtle">
        <Icon icon={ArrowRight01Icon} size="sm" />
      </Text>
    </TableCell>
  );
}

export function ToolsTable({
  apps,
  customTools,
  webSearch,
  selectedAppId,
  canManage,
}: ToolsTableProps) {
  return (
    <Table caption="Your tools and apps">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Name</TableHeaderCell>
          <TableHeaderCell>Used by</TableHeaderCell>
          <TableHeaderCell>State</TableHeaderCell>
          <TableHeaderCell align="end" labelHidden>
            Open
          </TableHeaderCell>
        </TableRow>
      </TableHead>

      <TableBody>
        <TableSectionRow
          columns={COLUMNS}
          action={
            canManage ? (
              <TextLink as={Link} href="/tools/new">
                Connect an app
              </TextLink>
            ) : undefined
          }
        >
          Apps · {apps.length}
        </TableSectionRow>
        {apps.length === 0 ? (
          <TableSectionRow columns={COLUMNS} variant="note">
            No apps connected yet. Connect HubSpot, Notion, Linear and others, or any MCP server by
            its address.
          </TableSectionRow>
        ) : (
          apps.map((app) => (
            <TableRow key={app.id} interactive selected={app.id === selectedAppId}>
              <TableCell>
                <Row gap="md" align="start" wrap={false}>
                  <IconTile>{app.name.charAt(0).toLocaleUpperCase()}</IconTile>
                  <Stack gap="none" className="min-w-0">
                    <Text size="sm" weight="medium">
                      <TextLink
                        as={Link}
                        href={`/tools?app=${app.id}`}
                        aria-current={app.id === selectedAppId ? "true" : undefined}
                      >
                        {app.name}
                      </TextLink>
                    </Text>
                    <Text size="xs" tone="subtle" clamp={2}>
                      {app.summary}
                    </Text>
                  </Stack>
                </Row>
              </TableCell>
              <TableCell>
                <UsedByCell agents={app.usedBy} />
              </TableCell>
              <TableCell nowrap>
                {app.lastErrorMessage === null ? (
                  <Badge
                    tone="success"
                    size="sm"
                    startIcon={<Icon icon={CheckmarkCircle02Icon} size="sm" />}
                  >
                    Connected
                  </Badge>
                ) : (
                  <Badge
                    tone="danger"
                    size="sm"
                    startIcon={<Icon icon={AlertCircleIcon} size="sm" />}
                  >
                    Not working
                  </Badge>
                )}
              </TableCell>
              <ChevronCell />
            </TableRow>
          ))
        )}

        <TableSectionRow
          columns={COLUMNS}
          action={
            canManage ? (
              <TextLink as={Link} href="/tools/custom/new">
                Add custom tool
              </TextLink>
            ) : undefined
          }
        >
          Custom tools · {customTools.length}
        </TableSectionRow>
        {customTools.length === 0 ? (
          <TableSectionRow columns={COLUMNS} variant="note">
            No custom tools yet. Make one for anything your own systems can do during a call: book
            an appointment, look up an order, create a lead.
          </TableSectionRow>
        ) : (
          customTools.map((tool) => (
            <TableRow key={tool.id} interactive>
              <TableCell>
                <Row gap="md" align="start" wrap={false}>
                  <IconTile>
                    <Icon icon={WebhookIcon} size="sm" />
                  </IconTile>
                  <Stack gap="none" className="min-w-0">
                    <Text size="sm" weight="medium" mono>
                      <TextLink as={Link} href={`/tools/custom/${tool.id}`}>
                        {tool.name}
                      </TextLink>
                    </Text>
                    <Text size="xs" tone="subtle" clamp={2}>
                      {tool.description}
                    </Text>
                    <Text size="xs" tone="subtle" mono>
                      {tool.request}
                    </Text>
                  </Stack>
                </Row>
              </TableCell>
              <TableCell>
                <UsedByCell agents={tool.usedBy} />
              </TableCell>
              <TableCell nowrap>
                {tool.usedBy.length === 0 ? (
                  <Badge
                    tone="neutral"
                    size="sm"
                    startIcon={<Icon icon={MinusSignIcon} size="sm" />}
                  >
                    Not in use
                  </Badge>
                ) : (
                  <Badge
                    tone="success"
                    size="sm"
                    startIcon={<Icon icon={CheckmarkCircle02Icon} size="sm" />}
                  >
                    Ready
                  </Badge>
                )}
              </TableCell>
              <ChevronCell />
            </TableRow>
          ))
        )}

        <TableSectionRow columns={COLUMNS}>Web search · 1</TableSectionRow>
        <TableRow interactive>
          <TableCell>
            <Row gap="md" align="start" wrap={false}>
              <IconTile>
                <Icon icon={Globe02Icon} size="sm" />
              </IconTile>
              <Stack gap="none" className="min-w-0">
                <Text size="sm" weight="medium">
                  <TextLink as={Link} href="/connections">
                    {webSearch.providerName ?? "Web search"}
                  </TextLink>
                </Text>
                <Text size="xs" tone="subtle" clamp={2}>
                  {webSearch.providerName === null
                    ? "Connect Exa so agents can look up current facts while they talk."
                    : "Look up current facts, such as opening hours or news, while the agent talks."}
                </Text>
              </Stack>
            </Row>
          </TableCell>
          <TableCell>
            <UsedByCell agents={webSearch.usedBy} />
          </TableCell>
          <TableCell nowrap>
            {webSearch.providerName === null ? (
              <Badge tone="neutral" size="sm" startIcon={<Icon icon={MinusSignIcon} size="sm" />}>
                Not connected
              </Badge>
            ) : (
              <Badge
                tone="success"
                size="sm"
                startIcon={<Icon icon={CheckmarkCircle02Icon} size="sm" />}
              >
                Connected
              </Badge>
            )}
          </TableCell>
          <ChevronCell />
        </TableRow>
      </TableBody>
    </Table>
  );
}
