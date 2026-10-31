import { Card, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * The agent list while it loads, in the shape of the list that replaces it: the
 * search and filter controls, the summary line, then rows with a name over a
 * description on the left and the figures to its right. A skeleton of the wrong shape
 * makes the page jump when the real rows arrive.
 */

const ROWS = 4;

export function AgentListSkeleton() {
  return (
    <Stack gap="lg" role="status" aria-busy="true" aria-label="Loading agents">
      <Stack gap="md">
        <Row gap="md" align="center">
          <Skeleton className="h-control-md grow basis-72" />
          <Skeleton className="h-control-md w-80" />
          <Skeleton className="h-control-md w-44" />
          <Skeleton className="h-control-md w-56" />
        </Row>
        <Skeleton variant="text" width="40%" />
      </Stack>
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
              <Skeleton variant="text" width="12%" />
              <Skeleton variant="text" width="10%" />
              <Skeleton variant="text" width="10%" />
              <Skeleton variant="text" width="12%" />
              <Skeleton variant="text" width="8%" />
            </Row>
          ))}
        </Stack>
      </Card>
    </Stack>
  );
}
