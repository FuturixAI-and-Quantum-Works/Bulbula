import { Box, Card, PageBody, PageHeader, Skeleton, Stack, VisuallyHidden } from "@voxai/ui";

/** The new-campaign form while its agents and numbers load: two columns, as it will be. */
export default function NewCampaignLoading() {
  return (
    <PageBody>
      <PageHeader eyebrow="Campaign" title="New campaign" />
      <Box className="grid grid-cols-1 gap-8 items-start lg:grid-cols-3" aria-busy="true">
        <VisuallyHidden>Loading the campaign form</VisuallyHidden>
        <Stack gap="lg" className="lg:col-span-2">
          {[0, 1].map((card) => (
            <Card key={card} padding="lg">
              <Stack gap="md">
                <Skeleton variant="text" width="30%" />
                <Skeleton height="2.5rem" />
                <Skeleton height="2.5rem" />
              </Stack>
            </Card>
          ))}
        </Stack>
        <Card padding="lg" variant="sunken">
          <Stack gap="md">
            <Skeleton variant="text" width="30%" />
            <Skeleton variant="text" />
            <Skeleton variant="text" width="80%" />
            <Skeleton height="2.5rem" />
          </Stack>
        </Card>
      </Box>
    </PageBody>
  );
}
