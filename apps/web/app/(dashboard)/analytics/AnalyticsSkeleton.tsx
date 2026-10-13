import { Card, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * The shape of the analytics content while it loads: range controls, four tiles and a
 * chart. Matches the page it replaces so nothing jumps when real content lands.
 */
export function AnalyticsSkeleton() {
  return (
    <div role="status" aria-label="Loading analytics">
      <Stack gap="lg">
        <Skeleton height="2rem" width="28rem" />
        <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          {["calls", "rate", "talk", "response"].map((tile) => (
            <Card key={tile}>
              <Stack gap="sm">
                <Skeleton variant="text" width="5rem" />
                <Skeleton height="2rem" width="8rem" />
                <Skeleton variant="text" width="10rem" />
              </Stack>
            </Card>
          ))}
        </Row>
        <Card>
          <Stack gap="md">
            <Skeleton variant="text" width="9rem" />
            <Skeleton height="12rem" />
          </Stack>
        </Card>
      </Stack>
    </div>
  );
}
