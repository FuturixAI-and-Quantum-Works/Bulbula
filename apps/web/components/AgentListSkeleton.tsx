import { Card, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * The agent list while it loads, in the shape of the list that replaces it: the
 * search and sort controls, then rows with a name over a description on the left and
 * the figures on the right. A skeleton of the wrong shape makes the page jump when
 * the real rows arrive.
 */

const ROWS = 4;

export function AgentListSkeleton() {
  return (
    <Stack gap="md" role="status" aria-busy="true" aria-label="Loading agents">
      <Row gap="md" align="center" justify="between">
        <Skeleton className="h-control-md w-full max-w-sm" />
        <Skeleton className="h-control-md w-48" />
      </Row>
      <Card padding="none">
        <Stack gap="none">
          {Array.from({ length: ROWS }, (_, index) => (
            <Row
              key={index}
              gap="xl"
              align="center"
              justify="between"
              wrap={false}
              className="px-4 py-4 border-b border-b-border-subtle last:border-b-0"
            >
              <Stack gap="sm" className="w-1/3">
                <Skeleton variant="text" width="60%" />
                <Skeleton variant="text" width="90%" />
              </Stack>
              <Skeleton variant="text" width="10%" />
              <Skeleton variant="text" width="10%" />
              <Skeleton variant="text" width="12%" />
              <Skeleton variant="text" width="12%" />
            </Row>
          ))}
        </Stack>
      </Card>
    </Stack>
  );
}
