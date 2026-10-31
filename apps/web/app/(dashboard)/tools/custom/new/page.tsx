import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Icon, PageBody, PageHeader, Row, Stack } from "@voxai/ui";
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
      <Stack gap="lg">
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/tools/new"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            Add a tool
          </ButtonLink>
        </Row>
        <PageHeader
          title="New custom tool"
          description={
            canManage
              ? "A request the agent can make during a call, such as booking an appointment in your system or looking up an order."
              : "Only an owner or admin can create tools."
          }
        />
      </Stack>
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
