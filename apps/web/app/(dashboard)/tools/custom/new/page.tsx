import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Icon, PageBody, PageHeader } from "@voxai/ui";
import { CustomToolForm } from "../../../../../components/CustomToolForm";
import { emptyCustomToolDraft } from "../../../../../lib/custom-tool-form";
import { canAdminister, requireWorkspace } from "../../../../../lib/session";

export const metadata: Metadata = { title: "New custom tool" };

/** Building a custom tool, such as booking an appointment in your own system. */
export default async function NewCustomToolPage() {
  const { workspace } = await requireWorkspace("/tools/custom/new");
  const canManage = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        eyebrow="Custom tool"
        title="New custom tool"
        description={
          canManage
            ? "A request the agent can make during a call, such as booking an appointment in your system or looking up an order."
            : "Only an owner or admin can create tools."
        }
        actions={
          <ButtonLink
            as={Link}
            href="/tools/new"
            variant="ghost"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            Add a tool
          </ButtonLink>
        }
      />
      {canManage ? (
        <CustomToolForm
          toolId={null}
          initialDraft={emptyCustomToolDraft}
          secretDisplayHint={null}
        />
      ) : null}
    </PageBody>
  );
}
