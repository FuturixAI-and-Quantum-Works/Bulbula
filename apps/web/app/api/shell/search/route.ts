import { NextResponse } from "next/server";
import { requireWorkspace } from "../../../../lib/session";
import { searchWorkspace } from "../../../../lib/shell-search";

/**
 * The command palette's search: agents, calls, numbers and campaigns matching `q`
 * in the active workspace.
 *
 * Scoped by `requireWorkspace()`, which reads the workspace from the session and
 * never from the request, so a caller cannot name someone else's. Never cached: the
 * answer changes with every call that ends.
 */

/** Longer than any name or number is useful to match, and bounds the `ILIKE`. */
const MAX_QUERY_LENGTH = 100;

export async function GET(request: Request): Promise<Response> {
  const { workspace } = await requireWorkspace();

  const term = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
  if (term === "") {
    return NextResponse.json(
      { agents: [], calls: [], numbers: [], campaigns: [] },
      { headers: { "cache-control": "no-store" } },
    );
  }

  const results = await searchWorkspace(workspace.id, term);
  return NextResponse.json(results, { headers: { "cache-control": "no-store" } });
}
