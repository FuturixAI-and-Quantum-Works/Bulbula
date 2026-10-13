import { Box, Card, PageBody, PageHeader, Skeleton, Stack, VisuallyHidden } from "@voxai/ui";

/**
 * The campaign list while the server reads it. Shaped like the rows it becomes (a name,
 * a status, a bar and a legend), so the page does not jump when the data arrives.
 */
export default function CampaignsLoading() {
  return (
    <PageBody>
      <PageHeader title="Campaigns" />
      <Card padding="none" aria-busy="true">
        <VisuallyHidden>Loading campaigns</VisuallyHidden>
        <Stack gap="none">
          {[0, 1, 2].map((row) => (
            <Box key={row} className="p-5 border-b border-b-border-subtle last:border-b-0">
              <Stack gap="md">
                <Skeleton variant="text" width="30%" />
                <Skeleton variant="text" width="45%" />
                <Skeleton height="0.5rem" className="rounded-full" />
                <Skeleton variant="text" width="35%" />
              </Stack>
            </Box>
          ))}
        </Stack>
      </Card>
    </PageBody>
  );
}
