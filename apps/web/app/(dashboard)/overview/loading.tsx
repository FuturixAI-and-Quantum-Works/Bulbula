import { Card, PageBody, PageHeader, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * What Overview shows while its queries run.
 *
 * Skeletons shaped like the panels they stand in for, so nothing jumps when the real
 * figures land. A skeleton rather than a zero: "0 calls" is a claim about the
 * workspace, and a placeholder is a claim only about the page.
 */
export default function OverviewLoading() {
  return (
    <PageBody>
      <PageHeader title="Overview" description="Loading what is happening right now." />

      <Card padding="sm">
        <Row gap="sm" align="stretch" className="grid grid-cols-1 lg:grid-cols-[auto_1fr]">
          <Card variant="sunken" padding="lg">
            <Stack gap="md" align="center" justify="center" className="h-full">
              <Skeleton height="10rem" width="10rem" />
              <Skeleton height="1rem" width="6rem" />
            </Stack>
          </Card>
          <Stack gap="md" className="p-4">
            <Skeleton height="1.5rem" width="100%" />
            <Skeleton height="1.5rem" width="100%" />
            <Skeleton height="1.5rem" width="60%" />
          </Stack>
        </Row>
      </Card>

      <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        {["calls", "answer-rate", "duration", "latency"].map((key) => (
          <Card key={key}>
            <Stack gap="sm">
              <Skeleton height="1rem" width="40%" />
              <Skeleton height="2rem" width="50%" />
              <Skeleton height="0.75rem" width="70%" />
            </Stack>
          </Card>
        ))}
      </Row>

      <Card>
        <Stack gap="md">
          <Skeleton height="1.25rem" width="9rem" />
          <Skeleton height="3rem" width="100%" />
        </Stack>
      </Card>
    </PageBody>
  );
}
