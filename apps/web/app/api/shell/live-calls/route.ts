import { NextResponse } from "next/server";
import { requireWorkspace } from "../../../../lib/session";
import { countLiveCallsNow } from "../../../../lib/queries/overview";

/**
 * How many calls are connected right now, for the count beside Calls in the sidebar.
 *
 * The sidebar lives in a layout, which does not re-render on a client navigation, so
 * the count it was given on first load would go stale the moment a call started. The
 * shell polls this instead of refreshing the whole route. Workspace-scoped through the
 * session, like every other query, and never cached: a count that lags by a minute is
 * the bug it exists to fix.
 */

export async function GET(): Promise<Response> {
  const { workspace } = await requireWorkspace();
  const count = await countLiveCallsNow(workspace.id);
  return NextResponse.json({ count }, { headers: { "cache-control": "no-store" } });
}
