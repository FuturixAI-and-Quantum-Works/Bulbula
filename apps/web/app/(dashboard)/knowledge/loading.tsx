import { Card, PageBody, Row, Skeleton, SkeletonText, Stack } from "@voxai/ui";

export default function KnowledgeLoading() {
  return (
    <PageBody>
      <Stack gap="xs">
        <Skeleton height="2rem" width="12rem" />
        <Skeleton variant="text" width="24rem" />
      </Stack>

      <Skeleton height="3.5rem" />

      <Stack gap="md" role="status" aria-label="Loading knowledge bases">
        {[0, 1].map((index) => (
          <Card key={index}>
            <Stack gap="sm">
              <Row gap="md" align="center" justify="between">
                <Skeleton variant="text" width="10rem" />
                <Skeleton variant="text" width="6rem" />
              </Row>
              <SkeletonText lines={1} label="Loading description" />
              <Skeleton variant="text" width="8rem" />
            </Stack>
          </Card>
        ))}
      </Stack>
    </PageBody>
  );
}
