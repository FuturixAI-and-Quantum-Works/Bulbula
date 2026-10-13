import {
  Button,
  Card,
  Row,
  Stack,
  Status,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  type StatusTone,
} from "@voxai/ui";
import { formatPhoneNumber } from "../lib/format";
import type { ImportOutcome } from "../lib/number-routing";

const OUTCOME = {
  imported: { tone: "success", text: "Imported" },
  imported_not_routed: { tone: "warning", text: "Imported, not routed" },
  skipped: { tone: "neutral", text: "Skipped" },
} satisfies Record<ImportOutcome["outcome"], { tone: StatusTone; text: string }>;

export type ImportResultListProps = {
  results: readonly ImportOutcome[];
  onDone: () => void;
};

export function ImportResultList({ results, onDone }: ImportResultListProps) {
  return (
    <Stack gap="lg">
      <Card padding="none" className="overflow-hidden">
        <Table caption="Import results" stickyHeader>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Number</TableHeaderCell>
              <TableHeaderCell>Result</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {results.map((result) => (
              <TableRow key={result.e164}>
                <TableCell nowrap>
                  <Text size="sm" mono>
                    {formatPhoneNumber(result.e164) ?? result.e164}
                  </Text>
                </TableCell>
                <TableCell>
                  <Stack gap="xs" align="start">
                    <Status size="sm" tone={OUTCOME[result.outcome].tone}>
                      {OUTCOME[result.outcome].text}
                    </Status>
                    {result.message === undefined ? null : (
                      <Text size="xs" tone="muted">
                        {result.message}
                      </Text>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <Row justify="end">
        <Button variant="primary" onClick={onDone}>
          Done
        </Button>
      </Row>
    </Stack>
  );
}
