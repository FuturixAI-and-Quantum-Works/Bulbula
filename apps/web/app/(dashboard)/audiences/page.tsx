import type { Metadata } from "next";
import Link from "next/link";
import {
  FilterHorizontalIcon,
  InformationCircleIcon,
  PlusSignIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { and, desc, eq, ilike } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  Box,
  ButtonLink,
  Callout,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Tag,
  Text,
  TextLink,
} from "@voxai/ui";
import { formatCount, formatDateTime } from "../../../lib/format";
import { likePattern, parseSearchText } from "../../../lib/like-pattern";
import { canAdminister, requireWorkspace } from "../../../lib/session";
import { ListSearch } from "../../../components/ListSearch";

export const metadata: Metadata = { title: "Contact lists" };

/** How many of a list's columns the row names before "+N". */
const SHOWN_COLUMNS = 3;

/**
 * Saved contact lists, to call in more than one campaign without uploading them again.
 *
 * The table says what a list holds and when it was saved. It does not say which campaigns
 * used it: a campaign copies its contacts when it is created and keeps no link back, so
 * "last used" would be a guess. The callout under the table says the copy rule instead,
 * since that is the thing someone editing a list needs to know.
 */
export default async function AudiencesPage({ searchParams }: PageProps<"/audiences">) {
  const { workspace } = await requireWorkspace("/audiences");
  const search = parseSearchText(await searchParams);

  const lists = await getDb()
    .select({
      id: schema.audience.id,
      name: schema.audience.name,
      contactCount: schema.audience.contactCount,
      columns: schema.audience.columns,
      createdAt: schema.audience.createdAt,
    })
    .from(schema.audience)
    .where(
      and(
        eq(schema.audience.workspaceId, workspace.id),
        search === "" ? undefined : ilike(schema.audience.name, likePattern(search)),
      ),
    )
    .orderBy(desc(schema.audience.createdAt));

  const mayManage = canAdminister(workspace.role);
  const newList = mayManage ? (
    <ButtonLink
      as={Link}
      href="/audiences/new"
      variant="primary"
      size="lg"
      startIcon={<Icon icon={PlusSignIcon} />}
    >
      New contact list
    </ButtonLink>
  ) : undefined;

  const totalContacts = lists.reduce((sum, list) => sum + list.contactCount, 0);

  return (
    <PageBody>
      <PageHeader
        title="Contact lists"
        description="Upload a list once and call it in as many campaigns as you like."
        actions={newList}
      />

      {lists.length === 0 && search === "" ? (
        <Card padding="none">
          <EmptyState
            icon={<Icon icon={UserGroupIcon} size="display" />}
            title="No contact lists yet"
            description="Save a CSV of people to call, with a column for each detail the agent should know. A campaign can then call the whole list."
            action={newList}
          />
        </Card>
      ) : (
        <>
          <Row gap="md" align="center" justify="between">
            <ListSearch
              label="Search contact lists"
              placeholder="List name"
              hasFilters={search !== ""}
              clearLabel="Clear search"
            />
            <Text size="sm" tone="subtle">
              <Text as="span" size="data" mono tone="default">
                {formatCount(totalContacts)}
              </Text>{" "}
              {totalContacts === 1 ? "contact" : "contacts"} across {formatCount(lists.length)}{" "}
              {lists.length === 1 ? "list" : "lists"}
            </Text>
          </Row>

          {lists.length === 0 ? (
            <Card padding="none">
              <EmptyState
                icon={<Icon icon={FilterHorizontalIcon} size="display" />}
                title="No lists match"
                description="Nothing in this workspace has that name. Try a shorter one."
                action={
                  <ButtonLink as={Link} href="/audiences" variant="secondary">
                    Clear search
                  </ButtonLink>
                }
              />
            </Card>
          ) : (
            <Table caption="Contact lists, newest first" className="min-w-2xl">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>List</TableHeaderCell>
                  <TableHeaderCell align="end">Contacts</TableHeaderCell>
                  <TableHeaderCell>Saved</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {lists.map((list) => (
                  <TableRow key={list.id} interactive>
                    <TableCell>
                      <Stack gap="xs">
                        <TextLink as={Link} href={`/audiences/${list.id}`}>
                          {list.name}
                        </TextLink>
                        <Row gap="xs" align="center">
                          {list.columns.length === 0 ? (
                            <Text size="xs" tone="subtle">
                              Numbers only
                            </Text>
                          ) : (
                            <>
                              {list.columns.slice(0, SHOWN_COLUMNS).map((column) => (
                                <Tag key={column} mono>
                                  {`{${column}}`}
                                </Tag>
                              ))}
                              {list.columns.length > SHOWN_COLUMNS ? (
                                <Text size="xs" tone="subtle">
                                  {`+${list.columns.length - SHOWN_COLUMNS}`}
                                </Text>
                              ) : null}
                            </>
                          )}
                        </Row>
                      </Stack>
                    </TableCell>
                    <TableCell align="end" tabular>
                      {formatCount(list.contactCount)}
                    </TableCell>
                    <TableCell nowrap>
                      <Text size="sm">{formatDateTime(list.createdAt, workspace.timezone)}</Text>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          <Box>
            <Callout
              tone="info"
              title="A campaign copies its list when you create it"
              icon={<Icon icon={InformationCircleIcon} />}
            >
              Editing or deleting a list later never changes who a running campaign calls. Choose
              &ldquo;Use a saved list&rdquo; under Contacts when you create a campaign.
            </Callout>
          </Box>
        </>
      )}
    </PageBody>
  );
}
