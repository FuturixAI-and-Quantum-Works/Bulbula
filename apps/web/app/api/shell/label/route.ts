import { NextResponse } from "next/server";
import { z } from "zod";
import { requireWorkspace } from "../../../../lib/session";
import { resolveRecordLabel } from "../../../../lib/shell-search";

/**
 * The name of one record, for the header's breadcrumb.
 *
 * The URL carries an id and a breadcrumb should read "Agents / Order support", so
 * the header asks here. Workspace-scoped for the same reason as everything else: a
 * name is data, and an id from the URL is user input. A record in another
 * workspace answers 404, indistinguishable from one that does not exist.
 */

const querySchema = z.object({
  record: z.enum(["agent", "call", "campaign", "knowledge", "audience"]),
  id: z.string().min(1).max(64),
});

export async function GET(request: Request): Promise<Response> {
  const { workspace } = await requireWorkspace();

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return new Response("Bad request", { status: 400 });

  const label = await resolveRecordLabel(workspace.id, parsed.data.record, parsed.data.id);
  if (label === null) return new Response("Not found", { status: 404 });

  return NextResponse.json({ label }, { headers: { "cache-control": "private, max-age=30" } });
}
