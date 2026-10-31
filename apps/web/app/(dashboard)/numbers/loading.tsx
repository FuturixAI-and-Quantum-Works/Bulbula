import {
  Card,
  PageBody,
  Row,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@voxai/ui";

const ROWS = [0, 1, 2, 3] as const;

/** Header and table in the shape of the loaded page, so nothing jumps when it lands. */
export default function NumbersLoading() {
  return (
    <PageBody>
      <Row justify="between" align="start" wrap={false}>
        <Stack gap="sm">
          <Skeleton variant="text" width="10rem" height="3.5rem" />
          <Skeleton variant="text" width="26rem" />
        </Stack>
        <Skeleton width="9rem" height="2.5rem" />
      </Row>

      <Card padding="none" className="overflow-hidden" role="status" aria-label="Loading numbers">
        <Table caption="Loading phone numbers">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Number</TableHeaderCell>
              <TableHeaderCell>Carrier</TableHeaderCell>
              <TableHeaderCell>Capabilities</TableHeaderCell>
              <TableHeaderCell>Answered by</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell labelHidden align="end">
                Actions
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {ROWS.map((row) => (
              <TableRow key={row}>
                <TableCell>
                  <Stack gap="xs">
                    <Skeleton variant="text" width="8rem" />
                    <Skeleton variant="text" width="5rem" />
                  </Stack>
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="4rem" />
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="7rem" />
                </TableCell>
                <TableCell>
                  <Skeleton width="12rem" height="2rem" />
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="6rem" />
                </TableCell>
                <TableCell align="end">
                  <Skeleton variant="text" width="3.5rem" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </PageBody>
  );
}
