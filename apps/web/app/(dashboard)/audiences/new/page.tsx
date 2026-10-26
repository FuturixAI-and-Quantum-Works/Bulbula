import type { Metadata } from "next";
import { Callout, Card, PageBody, PageHeader } from "@voxai/ui";
import { AudienceForm } from "../../../../components/AudienceForm";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "New contact list" };

export default async function NewAudiencePage() {
  const { workspace } = await requireWorkspace("/audiences/new");

  return (
    <PageBody className="max-w-3xl">
      <PageHeader
        title="New contact list"
        description="A CSV with a phone number on each row, and any columns the agent should know about the person."
      />
      {canAdminister(workspace.role) ? (
        <Card padding="lg">
          <AudienceForm />
        </Card>
      ) : (
        <Callout tone="info" title="Only an owner or admin can save contact lists" />
      )}
    </PageBody>
  );
}
