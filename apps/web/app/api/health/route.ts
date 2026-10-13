import { sql } from "drizzle-orm";
import { getDb } from "@voxai/db";

/**
 * Liveness for load balancers, Render's health check, and `docker compose`.
 *
 * Answers 503 when Postgres is unreachable, because every page needs it. `select 1`
 * keeps the probe to one round trip on a pooled connection. Public, and the body
 * names no host or error, so it tells an anonymous caller nothing.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
