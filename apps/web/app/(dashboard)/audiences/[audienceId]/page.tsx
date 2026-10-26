import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Megaphone01Icon } from "@hugeicons/core-free-icons";
import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  ButtonLink,
  Card,
  DescriptionList,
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
  Text,
} from "@voxai/ui";
import { DeleteAudienceButton } from "../../../../components/DeleteAudienceButton";
import { formatCount, formatDateTime, formatPhoneNumber } from "../../../../lib/format";
import { isUuid } from "../../../../lib/shell-search";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Contact list" };

/** Rows shown here; the whole list is what a campaign calls. */
const PREVIEW_ROWS = 100;

export default async function AudiencePage({ params }: PageProps<"/audiences/[audienceId]">) {
  const { audienceId } = await params;
  const { workspace } = await requireWorkspace(`/audiences/${audienceId}`);
  // A path segment is user input, and Postgres refuses a non-UUID for a `uuid` column.
  if (!isUuid(audienceId)) notFound();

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

  const contacts = await db
    .select({
      id: schema.audienceContact.id,
      toNumber: schema.audienceContact.toNumber,
      variables: schema.audienceContact.variables,
    })
    .from(schema.audienceContact)
    .where(eq(schema.audienceContact.audienceId, list.id))
    .orderBy(asc(schema.audienceContact.createdAt), asc(schema.audienceContact.id))
    .limit(PREVIEW_ROWS);

  const mayManage = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        eyebrow="Contact list"
        title={list.name}
        description={`${formatCount(list.contactCount)} ${list.contactCount === 1 ? "contact" : "contacts"}, saved ${formatDateTime(list.createdAt, workspace.timezone)}.`}
        actions={
          mayManage ? (
            <Row gap="sm">
              <ButtonLink
                as={Link}
                href="/campaigns/new"
                variant="primary"
                startIcon={<Icon icon={Megaphone01Icon} />}
              >
                Start a campaign
              </ButtonLink>
              <DeleteAudienceButton audienceId={list.id} audienceName={list.name} />
            </Row>
          ) : null
        }
      />

      <Card padding="lg">
        <DescriptionList
          layout="columns"
          items={[
            {
              term: "Columns",
              value:
                list.columns.length === 0
                  ? "Numbers only"
                  : list.columns.map((column) => `{${column}}`).join(", "),
            },
            {
              term: "In a campaign",
              value: "Choose “Use a saved list” under Contacts when creating it.",
            },
          ]}
        />
      </Card>

      <Card padding="none">
        <Stack gap="none">
          <Text size="sm" tone="muted" className="p-4 pb-2">
            {list.contactCount > PREVIEW_ROWS
              ? `The first ${PREVIEW_ROWS} of ${formatCount(list.contactCount)}`
              : "Every contact on the list"}
          </Text>
          <Table caption="Contacts on this list">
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
                    <Text size="sm" mono>
                      {formatPhoneNumber(contact.toNumber) ?? contact.toNumber}
                    </Text>
                  </TableCell>
                  {list.columns.map((column) => (
                    <TableCell key={column}>
                      <Text size="sm">{contact.variables[column] ?? ""}</Text>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Stack>
      </Card>
    </PageBody>
  );
}
