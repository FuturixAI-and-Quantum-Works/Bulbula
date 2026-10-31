import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { listHttpTools } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader } from "@voxai/ui";
import { AgentLinks } from "../../../../../components/AgentLinks";
import { CustomToolForm } from "../../../../../components/CustomToolForm";
import { draftFromTool } from "../../../../../lib/custom-tool-form";
import { agentsUsing, listAgentsWithConfig } from "../../../../../lib/queries/agent-uses";
import { requireWorkspace } from "../../../../../lib/session";

export const metadata: Metadata = { title: "Custom tool" };

/**
 * Editing one custom tool, and testing it.
 *
 * The tool is found in this workspace's own list, so an id from another workspace is a
 * 404 rather than a confirmation that it exists.
 */
export default async function CustomToolPage({ params }: PageProps<"/tools/custom/[toolId]">) {
  const { toolId } = await params;
  const { workspace } = await requireWorkspace(`/tools/custom/${toolId}`);
  const [tools, agents] = await Promise.all([
    listHttpTools({ workspaceId: workspace.id }),
    listAgentsWithConfig(workspace.id),
  ]);
  const tool = tools.find((candidate) => candidate.id === toolId);
  if (tool === undefined) notFound();

  const users = agentsUsing(agents, (config) => config.toolIds.includes(tool.id));
  const others = users.length - 1;

  return (
    <PageBody>
      <PageHeader
        eyebrow="Custom tool"
        title={tool.definition.name}
        description={
          <>
            Changes apply to the next call of every agent that uses this tool.{" "}
            {users.length === 0 ? (
              "No agent uses it yet."
            ) : (
              <>
                Used by <AgentLinks agents={users.slice(0, 1)} />
                {others === 0
                  ? ""
                  : others === 1
                    ? " and 1 more agent"
                    : ` and ${others} more agents`}
                .
              </>
            )}
          </>
        }
        actions={
          <ButtonLink
            as={Link}
            href="/tools"
            variant="ghost"
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            All tools
          </ButtonLink>
        }
      />
      <CustomToolForm
        toolId={tool.id}
        initialDraft={draftFromTool(tool.definition, tool.secretHeaderName)}
        secretDisplayHint={tool.secretDisplayHint}
      />
    </PageBody>
  );
}
