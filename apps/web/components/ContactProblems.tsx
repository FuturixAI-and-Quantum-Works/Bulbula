import { Alert02Icon, CancelCircleIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Heading,
  Icon,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
} from "@voxai/ui";
import { groupContactProblems, type ParsedContactList, type RejectedContactRow } from "@voxai/core";
import { formatCount } from "../lib/format";

/**
 * Every reason a row will not be called, once, with how many rows it covers and the
 * lines to open in the spreadsheet.
 *
 * ## Why this is content, not an error state
 *
 * A contact silently dropped from an upload is a phone call that never happens, and
 * nothing anywhere reports it: 5,000 rows go in, 4,850 are dialled, and the 150 who were
 * never called are indistinguishable from people who did not answer. So the report is
 * as visible as the preview of the rows that were accepted.
 */

/** How many distinct reasons to list before summarising the rest. */
const MAX_LISTED_REASONS = 8;

/**
 * One duplicate's reason without the reference id in it, so a hundred rows repeating a
 * hundred different references read as one reason and not a hundred.
 */
function genericDuplicateReason(row: RejectedContactRow): RejectedContactRow {
  return row.reason.startsWith("Repeats reference")
    ? { ...row, reason: "Repeats a reference id from an earlier row." }
    : row;
}

export type ContactProblemsProps = {
  parsed: ParsedContactList;
};

export function ContactProblems({ parsed }: ContactProblemsProps) {
  const reasons = [
    ...groupContactProblems(parsed.rejected).map((group) => ({
      ...group,
      kind: "rejected" as const,
    })),
    ...groupContactProblems(parsed.duplicates.map(genericDuplicateReason)).map((group) => ({
      ...group,
      kind: "duplicate" as const,
    })),
  ];

  if (reasons.length === 0) return null;

  const listed = reasons.slice(0, MAX_LISTED_REASONS);
  const unlisted = reasons.length - listed.length;

  return (
    <Stack as="section" gap="md" aria-label="Rows that will not be called">
      <Stack gap="xs">
        <Heading level={2} size="lg">
          Rows that will not be called
        </Heading>
        <Text size="sm" tone="muted">
          Grouped by reason, with the lines to open in your spreadsheet. A missing country code is
          the commonest cause.
        </Text>
      </Stack>
      <Table
        caption="Rows that will not be called, grouped by reason"
        density="compact"
        className="min-w-xl"
      >
        <TableHead>
          <TableRow>
            <TableHeaderCell>Why</TableHeaderCell>
            <TableHeaderCell align="end">Rows</TableHeaderCell>
            <TableHeaderCell>Lines</TableHeaderCell>
            <TableHeaderCell>Example</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {listed.map((group) => (
            <TableRow key={`${group.kind}-${group.reason}`}>
              <TableCell>
                <Stack gap="xs" align="start">
                  <Badge
                    tone={group.kind === "rejected" ? "danger" : "warning"}
                    startIcon={
                      <Icon icon={group.kind === "rejected" ? CancelCircleIcon : Alert02Icon} />
                    }
                  >
                    {group.kind === "rejected" ? "Rejected" : "Duplicate"}
                  </Badge>
                  <Text size="sm" tone="muted">
                    {group.reason}
                  </Text>
                </Stack>
              </TableCell>
              <TableCell align="end" tabular>
                {formatCount(group.count)}
              </TableCell>
              <TableCell nowrap>
                <Text as="span" size="sm" mono tone="muted">
                  {group.lines.join(", ")}
                  {group.count > group.lines.length ? ", …" : ""}
                </Text>
              </TableCell>
              <TableCell nowrap>
                {group.example === undefined ? (
                  <Text as="span" size="sm" tone="subtle">
                    empty
                  </Text>
                ) : (
                  <Text as="span" size="sm" mono>
                    {group.example}
                  </Text>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Text size="xs" tone="subtle">
        {unlisted > 0
          ? `And ${formatCount(unlisted)} more ${unlisted === 1 ? "reason" : "reasons"}. `
          : ""}
        Fix these and upload again. Rows carrying a reference id are not called twice.
      </Text>
    </Stack>
  );
}
