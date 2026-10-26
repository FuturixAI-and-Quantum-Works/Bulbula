import type { Metadata } from "next";
import Link from "next/link";
import { PlusSignIcon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import {
  ButtonLink,
  Card,
  EmptyState,
  Icon,
  PageBody,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
} from "@voxai/ui";
import { formatCount, formatDateTime } from "../../../lib/format";
import { canAdminister, requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Contact lists" };

/**
 * Saved contact lists, to call in more than one campaign without uploading them again.
 */
export default async function AudiencesPage() {
  const { workspace } = await requireWorkspace("/audiences");
  const lists = await getDb()
    .select({
      id: schema.audience.id,
      name: schema.audience.name,
      contactCount: schema.audience.contactCount,
      columns: schema.audience.columns,
      createdAt: schema.audience.createdAt,
    })
    .from(schema.audience)
    .where(eq(schema.audience.workspaceId, workspace.id))
    .orderBy(desc(schema.audience.createdAt));

  const mayManage = canAdminister(workspace.role);
  const newList = mayManage ? (
    <ButtonLink
      as={Link}
      href="/audiences/new"
      variant="primary"
      startIcon={<Icon icon={PlusSignIcon} />}
    >
      New contact list
    </ButtonLink>
  ) : null;

  return (
    <PageBody>
      <PageHeader
        title="Contact lists"
        description="Upload a list once and call it in as many campaigns as you like."
        actions={newList}
      />
      <Card padding="none">
        {lists.length === 0 ? (
          <EmptyState
            icon={<Icon icon={UserGroupIcon} size="display" />}
            title="No contact lists yet"
            description="Save a CSV of people to call, with a column for each detail the agent should know. A campaign can then call the whole list."
            action={newList}
          />
        ) : (
          <Table caption="Saved contact lists, newest first">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell align="end">Contacts</TableHeaderCell>
                <TableHeaderCell>Columns</TableHeaderCell>
                <TableHeaderCell>Saved</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {lists.map((list) => (
                <TableRow key={list.id}>
                  <TableCell>
                    <TextLink as={Link} href={`/audiences/${list.id}`} tone="accent">
                      {list.name}
                    </TextLink>
                  </TableCell>
                  <TableCell align="end" tabular>
                    {formatCount(list.contactCount)}
                  </TableCell>
                  <TableCell>
                    <Text size="sm" tone="muted" truncate>
                      {list.columns.length === 0 ? "Numbers only" : list.columns.join(", ")}
                    </Text>
                  </TableCell>
                  <TableCell nowrap>
                    <Text size="sm">{formatDateTime(list.createdAt, workspace.timezone)}</Text>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </PageBody>
  );
}
