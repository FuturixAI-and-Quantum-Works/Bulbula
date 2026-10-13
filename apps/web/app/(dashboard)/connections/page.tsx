import type { Metadata } from "next";
import { ConnectionsView } from "../../../components/ConnectionsView";
import { canAdminister, requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Connections" };

/**
 * The route for Connections. It resolves the session and nothing else: the page itself
 * is `ConnectionsView`, so whichever route renders it only has to do this much.
 */
export default async function ConnectionsPage() {
  const { workspace } = await requireWorkspace("/connections");

  return <ConnectionsView workspaceId={workspace.id} canEdit={canAdminister(workspace.role)} />;
}
