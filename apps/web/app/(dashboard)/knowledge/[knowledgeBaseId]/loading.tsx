import { Card, PageBody, Row, Skeleton, Stack } from "@voxai/ui";

export default function KnowledgeBaseLoading() {
  return (
    <PageBody>
      <Stack gap="lg">
        <Skeleton height="2rem" width="10rem" />
        <Stack gap="xs">
          <Skeleton height="2rem" width="16rem" />
          <Skeleton variant="text" width="24rem" />
        </Stack>
      </Stack>

      <Skeleton height="3.5rem" />

      <Card>
        <Row gap="lg" align="stretch" className="grid grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Stack key={index} gap="xs">
              <Skeleton variant="text" width="5rem" />
              <Skeleton height="2rem" width="4rem" />
            </Stack>
          ))}
        </Row>
      </Card>

      <Card padding="none">
        <Stack gap="none" role="status" aria-label="Loading sources">
          <Stack gap="none" className="p-4 pb-2">
            <Skeleton variant="text" width="6rem" />
          </Stack>
          {[0, 1, 2].map((index) => (
            <Row key={index} gap="md" align="center" justify="between" className="px-4 py-3">
              <Skeleton variant="text" width="50%" />
              <Skeleton variant="text" width="6rem" />
            </Row>
          ))}
        </Stack>
      </Card>
    </PageBody>
  );
}
