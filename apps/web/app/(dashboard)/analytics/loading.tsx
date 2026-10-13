import { PageBody, PageHeader } from "@voxai/ui";
import { AnalyticsSkeleton } from "./AnalyticsSkeleton";

/** First load of the page, before the workspace is even resolved. */
export default function AnalyticsLoading() {
  return (
    <PageBody wide>
      <PageHeader title="Analytics" />
      <AnalyticsSkeleton />
    </PageBody>
  );
}
