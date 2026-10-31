import { PageBody } from "@voxai/ui";
import { NotFoundBody } from "../../components/NotFoundBody";

/**
 * What a dashboard page shows when it calls `notFound()`: an agent, call or campaign
 * that does not exist or belongs to another workspace. Inside the group, so the sidebar
 * stays and the person can move on.
 */
export default function DashboardNotFound() {
  return (
    <PageBody>
      <NotFoundBody />
    </PageBody>
  );
}
