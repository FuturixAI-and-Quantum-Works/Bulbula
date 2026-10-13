import { Box, Card, PageBody, Skeleton, Stack, VisuallyHidden } from "@voxai/ui";

/** A campaign while the server reads it: the header, the progress card, the table. */
export default function CampaignDetailLoading() {
  return (
    <PageBody>
      <Stack gap="md" aria-busy="true">
        <VisuallyHidden>Loading campaign</VisuallyHidden>
        <Skeleton variant="text" width="8rem" />
        <Skeleton height="2.5rem" width="24rem" />
        <Skeleton variant="text" width="30%" />
      </Stack>
      <Card padding="lg">
        <Stack gap="md">
          <Skeleton variant="text" width="6rem" />
          <Skeleton height="0.5rem" className="rounded-full" />
          <Skeleton variant="text" width="40%" />
        </Stack>
      </Card>
      <Card padding="none">
        <Stack gap="none">
          {[0, 1, 2, 3, 4].map((row) => (
            <Box key={row} className="p-4 border-b border-b-border-subtle last:border-b-0">
              <Skeleton variant="text" width="60%" />
            </Box>
          ))}
        </Stack>
      </Card>
    </PageBody>
  );
}
