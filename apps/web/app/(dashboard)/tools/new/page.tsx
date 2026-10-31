import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Icon, PageBody, PageHeader } from "@voxai/ui";
import { AddToolCatalog } from "../../../../components/AddToolCatalog";
import { mcpRedirectUri } from "../../../../lib/mcp-oauth";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Add a tool" };

/**
 * Adding something an agent can use: an app from the catalog, a server by its URL, or a
 * custom tool. The custom tool has its own page, since it is a form of its own.
 */
export default async function AddToolPage() {
  const { workspace } = await requireWorkspace("/tools/new");
  const canManage = canAdminister(workspace.role);

  return (
    <PageBody>
      <PageHeader
        title="Add a tool"
        description={
          canManage
            ? "Connect an app your team already uses, or build a tool for your own system. Agents you turn it on for can use it during a call."
            : "Only an owner or admin can add tools."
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
      {canManage ? <AddToolCatalog redirectUri={mcpRedirectUri()} /> : null}
    </PageBody>
  );
}
