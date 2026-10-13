import { Card, PageBody, PageHeader, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * The call list while its query runs.
 *
 * Shaped like the page it stands in for: the title is real, because it is known
 * before any data arrives, and the rows are the same height as the dense table's, so
 * nothing jumps when the content lands.
 */
export default function CallsLoading() {
  return (
    <PageBody wide>
      <PageHeader
        title="Calls"
        description="Every call this workspace has placed or received, with its transcript and recording."
      />

      <Row gap="sm" wrap>
        <Skeleton height="var(--spacing-control-sm)" className="min-w-0 grow basis-64" />
        <Skeleton height="var(--spacing-control-sm)" width="10rem" />
        <Skeleton height="var(--spacing-control-sm)" width="9rem" />
        <Skeleton height="var(--spacing-control-sm)" width="12rem" />
      </Row>

      <Card padding="none" aria-busy="true" aria-label="Loading calls">
        <Stack gap="none">
          {Array.from({ length: 12 }, (_, index) => (
            <Row
              key={index}
              gap="lg"
              align="center"
              wrap={false}
              className="border-b border-b-border-subtle px-4 py-2.5 last:border-b-0"
            >
              <Skeleton variant="text" width="6rem" />
              <Skeleton variant="text" width="10rem" />
              <Skeleton variant="text" width="9rem" className="grow" />
              <Skeleton variant="text" width="7rem" />
              <Skeleton variant="text" width="3rem" />
              <Skeleton variant="text" width="5rem" />
            </Row>
          ))}
        </Stack>
      </Card>
    </PageBody>
  );
}
