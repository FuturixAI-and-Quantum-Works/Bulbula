import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { listHttpTools } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader, Row, Stack } from "@voxai/ui";
import { CustomToolForm } from "../../../../../components/CustomToolForm";
import { draftFromTool } from "../../../../../lib/custom-tool-form";
import { requireWorkspace } from "../../../../../lib/session";

export const metadata: Metadata = { title: "Tool" };

/**
 * Editing one custom tool, and testing it.
 *
 * The tool is found in this workspace's own list, so an id from another workspace is a
 * 404 rather than a confirmation that it exists.
 */
export default async function CustomToolPage({ params }: PageProps<"/tools/custom/[toolId]">) {
  const { toolId } = await params;
  const { workspace } = await requireWorkspace(`/tools/custom/${toolId}`);
  const tool = (await listHttpTools({ workspaceId: workspace.id })).find(
    (candidate) => candidate.id === toolId,
  );
  if (tool === undefined) notFound();

  return (
    <PageBody>
      <Stack gap="lg">
        <Row gap="xs" align="center">
          <ButtonLink
            as={Link}
            href="/tools"
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All tools
          </ButtonLink>
        </Row>
        <PageHeader
          eyebrow="Custom tool"
          title={tool.definition.name}
          description="Changes apply to the next call of every agent that uses this tool."
        />
      </Stack>
      <CustomToolForm
        toolId={tool.id}
        initialDraft={draftFromTool(tool.definition, tool.secretHeaderName)}
        secretDisplayHint={tool.secretDisplayHint}
      />
    </PageBody>
  );
}
