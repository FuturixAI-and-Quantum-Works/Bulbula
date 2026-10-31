import { Box, Card, PageBody, Skeleton, Stack, VisuallyHidden } from "@voxai/ui";

/** A campaign while the server reads it: the header, progress and contacts, and the side cards. */
export default function CampaignDetailLoading() {
  return (
    <PageBody>
      <Stack gap="md" aria-busy="true">
        <VisuallyHidden>Loading campaign</VisuallyHidden>
        <Skeleton variant="text" width="8rem" />
        <Skeleton height="2.5rem" width="24rem" />
        <Skeleton variant="text" width="30%" />
      </Stack>
      <Box className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:items-start">
        <Stack gap="lg" className="min-w-0 lg:col-span-2">
          <Card padding="lg">
            <Stack gap="md">
              <Skeleton variant="text" width="6rem" />
              <Skeleton height="2.5rem" width="8rem" />
              <Skeleton height="0.875rem" className="rounded-full" />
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
        </Stack>
        <Stack gap="lg" className="min-w-0">
          <Card padding="lg">
            <Stack gap="md">
              <Skeleton variant="text" width="5rem" />
              <Skeleton height="4rem" />
            </Stack>
          </Card>
          <Card padding="lg">
            <Skeleton height="5rem" />
          </Card>
        </Stack>
      </Box>
    </PageBody>
  );
}
