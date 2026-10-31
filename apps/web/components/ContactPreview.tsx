import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import {
  Heading,
  Icon,
  Row,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  VisuallyHidden,
} from "@voxai/ui";
import type { ParsedContactList } from "@voxai/core";
import { formatCount, formatPhoneNumber } from "../lib/format";

/**
 * The first few contacts as the parser read them, so a wrong column is caught before
 * anything is saved or dialled.
 *
 * Someone who wrote `{first_name}` in a goal and uploaded a column called `FirstName`
 * has no other way to see the mismatch until the calls go out. Each accepted number
 * carries a tick and "Valid" for a screen reader, since a row that is on the list says
 * so in words rather than by being absent from the problems.
 */

/** How many contacts the preview shows. */
const PREVIEW_ROWS = 5;

/** How many variable columns fit beside the number before the table scrolls. */
const PREVIEW_COLUMNS = 4;

export type ContactPreviewProps = {
  parsed: ParsedContactList;
};

export function ContactPreview({ parsed }: ContactPreviewProps) {
  const rows = parsed.contacts.slice(0, PREVIEW_ROWS);
  const columns = parsed.variableColumns.slice(0, PREVIEW_COLUMNS);
  const hiddenColumns = parsed.variableColumns.length - columns.length;
  const hasReferences = parsed.contacts.some((contact) => contact.referenceId !== undefined);
  const caption = `First ${rows.length} of ${formatCount(parsed.contacts.length)} contacts that will be called`;

  return (
    <Stack as="section" gap="md" aria-label={caption}>
      <Stack gap="xs">
        <Heading level={2} size="lg">
          Check the columns
        </Heading>
        <Text size="sm" tone="muted">
          {caption}, in file order.
          {hiddenColumns > 0
            ? ` Showing the first ${PREVIEW_COLUMNS} columns of ${parsed.variableColumns.length}.`
            : ""}
        </Text>
      </Stack>
      <Table caption={caption} density="compact" className="min-w-xl">
        <TableHead>
          <TableRow>
            <TableHeaderCell>phone_number</TableHeaderCell>
            {hasReferences ? <TableHeaderCell>reference_id</TableHeaderCell> : null}
            {columns.map((column) => (
              <TableHeaderCell key={column}>{column}</TableHeaderCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((contact, index) => (
            <TableRow key={`${contact.toNumber}-${index}`}>
              <TableCell nowrap>
                <Row gap="xs" align="center" wrap={false}>
                  <Icon icon={CheckmarkCircle02Icon} size="sm" />
                  <VisuallyHidden>Valid: </VisuallyHidden>
                  <Text as="span" size="sm" mono>
                    {formatPhoneNumber(contact.toNumber) ?? contact.toNumber}
                  </Text>
                </Row>
              </TableCell>
              {hasReferences ? (
                <TableCell nowrap>
                  <Text as="span" size="sm" mono tone="muted">
                    {contact.referenceId ?? "—"}
                  </Text>
                </TableCell>
              ) : null}
              {columns.map((column) => (
                <TableCell key={column} nowrap>
                  {contact.variables[column] ?? (
                    <Text as="span" size="sm" tone="subtle">
                      —
                    </Text>
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Stack>
  );
}
