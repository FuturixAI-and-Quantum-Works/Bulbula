import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FilterHorizontalIcon, Megaphone01Icon } from "@hugeicons/core-free-icons";
import { and, asc, count, eq, ilike, or, sql } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  Box,
  ButtonLink,
  Card,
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
  Tag,
  Text,
} from "@voxai/ui";
import { DeleteAudienceButton } from "../../../../components/DeleteAudienceButton";
import { ListSearch } from "../../../../components/ListSearch";
import { formatCount, formatDateTime, formatPhoneNumber } from "../../../../lib/format";
import { likePattern, parseSearchText } from "../../../../lib/like-pattern";
import { isUuid } from "../../../../lib/shell-search";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Contact list" };

/** Rows shown here; the whole list is what a campaign calls. */
const PREVIEW_ROWS = 100;

export default async function AudiencePage({
  params,
  searchParams,
}: PageProps<"/audiences/[audienceId]">) {
  const { audienceId } = await params;
  const { workspace } = await requireWorkspace(`/audiences/${audienceId}`);
  // A path segment is user input, and Postgres refuses a non-UUID for a `uuid` column.
  if (!isUuid(audienceId)) notFound();

  const search = parseSearchText(await searchParams);

  const db = getDb();
  const lists = await db
    .select({
      id: schema.audience.id,
      name: schema.audience.name,
      columns: schema.audience.columns,
      contactCount: schema.audience.contactCount,
      createdAt: schema.audience.createdAt,
    })
    .from(schema.audience)
    .where(and(eq(schema.audience.id, audienceId), eq(schema.audience.workspaceId, workspace.id)))
    .limit(1);
  const list = lists[0];
  if (list === undefined) notFound();

  // The number or the value in any column, so "Pune" finds a contact whose city is Pune.
  // Only values are matched: casting the object to text would also match its keys, and a
  // search for "name" would then match every row.
  const contactFilter = and(
    eq(schema.audienceContact.audienceId, list.id),
    search === ""
      ? undefined
      : or(
          ilike(schema.audienceContact.toNumber, likePattern(search)),
          sql`exists (select 1 from jsonb_each_text(${schema.audienceContact.variables}) as cell where cell.value ilike ${likePattern(search)})`,
        ),
  );

  const contacts = await db
    .select({
      id: schema.audienceContact.id,
      toNumber: schema.audienceContact.toNumber,
      variables: schema.audienceContact.variables,
    })
    .from(schema.audienceContact)
    .where(contactFilter)
    .orderBy(asc(schema.audienceContact.createdAt), asc(schema.audienceContact.id))
    .limit(PREVIEW_ROWS);

  // The list's own count is the total; a search needs its own, or the caption would claim
  // the whole list matched.
  const matched =
    search === ""
      ? list.contactCount
      : ((await db.select({ total: count() }).from(schema.audienceContact).where(contactFilter))[0]
          ?.total ?? 0);

  const mayManage = canAdminister(workspace.role);
  const saved = formatDateTime(list.createdAt, workspace.timezone);

  return (
    <PageBody>
      <PageHeader
        eyebrow="Contact list"
        title={list.name}
        description={`${formatCount(list.contactCount)} ${list.contactCount === 1 ? "contact" : "contacts"}, saved ${saved}.`}
        actions={
          mayManage ? (
            <>
              <ButtonLink
                as={Link}
                href="/campaigns/new"
                variant="primary"
                startIcon={<Icon icon={Megaphone01Icon} />}
              >
                Start a campaign
              </ButtonLink>
              <DeleteAudienceButton audienceId={list.id} audienceName={list.name} />
            </>
          ) : undefined
        }
      />

      <Card padding="lg" as="section" aria-label="About this list">
        <Box className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <StatTile
            label="Contacts"
            value={formatCount(list.contactCount)}
            detail={`Saved ${saved}`}
          />

          <Stack gap="sm">
            <Text eyebrow size="xs" tone="subtle">
              Columns the agent can use
            </Text>
            {list.columns.length === 0 ? (
              <Text size="sm">Numbers only</Text>
            ) : (
              <Row gap="sm" align="center">
                {list.columns.map((column) => (
                  <Tag key={column} mono size="md">
                    {`{${column}}`}
                  </Tag>
                ))}
              </Row>
            )}
            <Text size="xs" tone="subtle">
              Use them in a campaign&apos;s goal exactly as written.
            </Text>
          </Stack>

          <Stack gap="sm">
            <Text eyebrow size="xs" tone="subtle">
              In a campaign
            </Text>
            <Text size="sm">
              Choose &ldquo;Use a saved list&rdquo; under Contacts when you create one.
            </Text>
            <Text size="xs" tone="subtle">
              Each campaign keeps its own copy, so edits here never change who it calls.
            </Text>
          </Stack>
        </Box>
      </Card>

      <Stack as="section" gap="md" aria-labelledby="audience-contacts">
        <Row gap="md" align="center" justify="between">
          <Heading level={2} size="lg" id="audience-contacts">
            Contacts
          </Heading>
          <Text size="xs" tone="subtle" aria-live="polite">
            {matched === 0
              ? "No matches"
              : matched > PREVIEW_ROWS
                ? `The first ${PREVIEW_ROWS} of ${formatCount(matched)}`
                : search === ""
                  ? "Every contact on the list"
                  : `${formatCount(matched)} ${matched === 1 ? "match" : "matches"}`}
          </Text>
        </Row>

        <ListSearch
          label="Search contacts"
          placeholder="Number or name"
          hasFilters={search !== ""}
          clearLabel="Clear search"
        />

        {contacts.length === 0 ? (
          <Card padding="none">
            <EmptyState
              compact
              icon={<Icon icon={FilterHorizontalIcon} size="display" />}
              title="No contacts match"
              description="Nothing on this list contains that. Try part of a number or a shorter word."
            />
          </Card>
        ) : (
          <Table caption="Contacts on this list" className="min-w-xl">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Number</TableHeaderCell>
                {list.columns.map((column) => (
                  <TableHeaderCell key={column}>{column}</TableHeaderCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {contacts.map((contact) => (
                <TableRow key={contact.id}>
                  <TableCell nowrap>
                    <Text as="span" size="sm" mono>
                      {formatPhoneNumber(contact.toNumber) ?? contact.toNumber}
                    </Text>
                  </TableCell>
                  {list.columns.map((column) => (
                    <TableCell key={column}>
                      <Text as="span" size="sm">
                        {contact.variables[column] ?? ""}
                      </Text>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Stack>
    </PageBody>
  );
}
