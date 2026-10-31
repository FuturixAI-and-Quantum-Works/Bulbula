import { Box, Card, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * The shape of the analytics content while it loads: four tiles, the wide calls chart and
 * a pair of panels under it. The range picker lives in the page header, which does not
 * suspend, so it is not drawn here. Matches the page it replaces so nothing jumps when
 * real content lands.
 */
function PanelSkeleton({ chartHeight }: { chartHeight: string }) {
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Skeleton variant="text" width="9rem" />
        <Skeleton variant="text" width="60%" />
        <Skeleton height={chartHeight} />
      </Stack>
    </Card>
  );
}

export function AnalyticsSkeleton() {
  return (
    <Box role="status" aria-label="Loading analytics">
      <Stack gap="xl">
        <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          {["calls", "rate", "talk", "response"].map((tile) => (
            <Card key={tile} padding="md">
              <Stack gap="sm">
                <Skeleton variant="text" width="5rem" />
                <Skeleton height="2rem" width="8rem" />
                <Skeleton variant="text" width="10rem" />
              </Stack>
            </Card>
          ))}
        </Row>
        <PanelSkeleton chartHeight="14rem" />
        <Row gap="xl" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
          <PanelSkeleton chartHeight="10rem" />
          <PanelSkeleton chartHeight="10rem" />
        </Row>
      </Stack>
    </Box>
  );
}
