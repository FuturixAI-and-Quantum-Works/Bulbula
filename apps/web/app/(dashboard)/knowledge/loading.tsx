import {
  Grid,
  PageBody,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@voxai/ui";

const ROWS = [0, 1, 2] as const;

/** Totals and table in the shape of the loaded list, so nothing jumps when it lands. */
export default function KnowledgeLoading() {
  return (
    <PageBody>
      <Stack gap="xs">
        <Skeleton height="2rem" width="12rem" />
        <Skeleton variant="text" width="24rem" />
      </Stack>

      <Grid columns="sm" gap="lg">
        {ROWS.map((row) => (
          <Skeleton key={row} height="4.5rem" />
        ))}
      </Grid>

      <Stack gap="none" role="status" aria-label="Loading knowledge bases">
        <Table caption="Loading knowledge bases">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Documents</TableHeaderCell>
              <TableHeaderCell>Size</TableHeaderCell>
              <TableHeaderCell>Used by</TableHeaderCell>
              <TableHeaderCell>Indexing</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {ROWS.map((row) => (
              <TableRow key={row}>
                <TableCell>
                  <Skeleton variant="text" width="10rem" />
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="3rem" />
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="4rem" />
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="8rem" />
                </TableCell>
                <TableCell>
                  <Skeleton variant="text" width="6rem" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Stack>
    </PageBody>
  );
}
