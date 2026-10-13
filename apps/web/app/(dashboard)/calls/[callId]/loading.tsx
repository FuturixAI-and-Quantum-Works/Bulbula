import { Box, Card, PageBody, Row, Skeleton, Stack } from "@voxai/ui";

/**
 * A call while its record and transcript load.
 *
 * Laid out as the real page is, in the same columns, so the content lands where the
 * skeleton was and nothing jumps.
 */
export default function CallDetailLoading() {
  return (
    <PageBody>
      <Skeleton variant="text" width="7rem" />

      <Stack gap="sm">
        <Skeleton height="var(--spacing-control-lg)" width="18rem" />
        <Row gap="md" wrap>
          <Skeleton variant="text" width="6rem" />
          <Skeleton variant="text" width="14rem" />
        </Row>
      </Stack>

      <Card aria-busy="true" aria-label="Loading call">
        <Stack gap="lg">
          <Stack gap="xs">
            <Skeleton variant="text" width="9rem" />
            <Skeleton variant="text" width="60%" />
          </Stack>
          <Box className="grid grid-cols-2 gap-6 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Stack key={index} gap="xs">
                <Skeleton variant="text" width="5rem" />
                <Skeleton height="var(--spacing-control-md)" width="6rem" />
              </Stack>
            ))}
          </Box>
        </Stack>
      </Card>

      <Box className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <Stack gap="lg">
            <Skeleton variant="text" width="6rem" />
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton
                key={index}
                height="var(--spacing-control-lg)"
                width={index % 2 === 0 ? "70%" : "55%"}
                className={index % 2 === 0 ? "" : "self-end"}
              />
            ))}
          </Stack>
        </Card>
        <Card>
          <Stack gap="md">
            <Skeleton variant="text" width="6rem" />
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} variant="text" />
            ))}
          </Stack>
        </Card>
      </Box>
    </PageBody>
  );
}
